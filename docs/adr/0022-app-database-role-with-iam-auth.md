# 0022. The app gets its own database role, signed in with IAM tokens

- Status: Accepted (Fahad accepted the proposals on 2026-12-11)
- Related: [0012](0012-workers-on-fargate.md) (one image, two commands; the migration image is a second target of the same Dockerfile)

## Context

The API and worker connect to RDS as the master user. RDS manages that password in Secrets Manager and rotates it (UNVERIFIED default: every 7 days). ECS injects `DB_PASSWORD` once, at task start, so after a rotation any new connection from a long-running task can fail until the next deploy. The master user can also change the schema, create roles and drop tables, which the running app never needs.

Two fixes were open: a separate app user with its own Secrets Manager secret and rotation that the app re-reads on authentication failure, or RDS IAM database authentication.

## Decision

Use **RDS IAM database authentication** for the API and worker, as a dedicated role (`outpost_app` by default).

- The role is created by the **migrate task**, which keeps running as the master user. After `prisma migrate deploy` it runs `scripts/deploy/ensure-app-role.sql`: create the role if missing, `GRANT rds_iam`, and give it `SELECT, INSERT, UPDATE, DELETE` on all tables and `USAGE, SELECT` on all sequences in `public`, plus default privileges for tables later migrations create. It cannot change the schema, create roles or read `_prisma_migrations`. The script is idempotent and runs on every deploy.
- The RDS instance sets `iam_database_authentication_enabled`. The API and worker task roles get `rds-db:connect` scoped to `dbuser:<DbiResourceId>/outpost_app` and nothing else. In IAM mode they also lose `secretsmanager:GetSecretValue` on the master secret and no longer get it injected.
- The app does not hold a password. For each new connection it asks the AWS SDK for a token valid for 15 minutes (UNVERIFIED) and passes it as the password. Tokens are only checked when a connection opens, so a pooled connection that outlives its token keeps working. There is no rotation to race.
- The switch is the Terraform variable `db_auth` (`master`, the default, or `iam`). With `iam`, the tasks get `DB_AUTH=iam`, `DB_USER` and `DB_REGION` instead of `DB_USER` and `DB_PASSWORD`.

**The app change this needs is not part of the infrastructure change** and must land before `db_auth = "iam"` is set anywhere: when `DB_AUTH=iam`, build the pool from `DB_HOST`, `DB_PORT`, `DB_NAME` and `DB_USER`, with TLS (`verify-full`, the RDS bundle is already in the image) and `password` set to an async function returning `new Signer({ hostname, port, username, region }).getAuthToken()` from `@aws-sdk/rds-signer`. `pg` accepts a function for `password` (UNVERIFIED for the installed `pg` and `@prisma/adapter-pg` versions); `PrismaPg` takes pool options as well as a connection string (UNVERIFIED). `env.ts` should accept `DB_AUTH=iam` in place of `DB_PASSWORD`. The `db:seed`, `admin:role` and `prisma.config.ts` paths keep using a password or `DATABASE_URL` (they run as the master user in the migrate task, or on a laptop).

Until then `db_auth = "master"` keeps today's behaviour, except that the migrate task now also creates the role (harmless).

## Consequences

- No password for the app to rotate, leak or re-read. Compromising the API gets a least-privilege role, not schema control.
- A new dependency, `@aws-sdk/rds-signer`, and a small amount of app code.
- IAM auth has a connection-rate limit per instance (UNVERIFIED, about 200 new connections per second), which a pooled app does not approach.
- Local development and CI keep using `DATABASE_URL`. The role SQL tolerates a Postgres without `rds_iam`, so the same file can be run against a local database.
- A new table is covered by default privileges only if its migration runs as the master user (it does), and the next deploy re-grants on all existing tables anyway.
- Migrations still run as the master user, whose RDS-managed password the migrate task reads at start. That task is short-lived, so rotation cannot catch it.

## Alternatives

- **Separate Secrets Manager secret with rotation.** Needs a rotation Lambda in the VPC (a Postgres single-user or alternating-users rotation template), an `outpost_app` password, and app code that re-reads the secret when authentication fails, with a window of failed requests when it does not. More moving parts than IAM auth, and a password that exists.
- **Re-reading only the master secret on failure.** Fixes the rotation race but leaves the app running as the master user. Rejected.
- **Stay as is until prod.** Rejected: the failure shows up as intermittent outages after the first rotation.
