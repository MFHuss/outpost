# Compliance gaps and tickets

*As of 2026-12-11. Owner: Fahad. Each ticket names the matrix rows it closes ([control-matrix.md](control-matrix.md)). Close a ticket by linking the pull request here and updating the row.*

Three kinds:

- **SOC-APP-nn:** changes in `apps/` or `packages/`, ready for an engineering session. Each says what done looks like.
- **SOC-INF-nn:** infrastructure or CI work not done in the first pass, with the reason.
- **SOC-ORG-nn:** things only the owner can do: approvals, accounts, contracts, people.

Priority: **P0** before any deploy; **P1** before real users; **P2** before an audit period starts; **P3** later.

## App tickets

### SOC-APP-01 (P0, closed): Upgrade Next.js past the critical advisories
- **Why:** the first Trivy scan (2026-12-11) found `next` 16.3.8 with GHSA-2464-fhr4-w9xw and GHSA-673q-mjm6-r5xr (CRITICAL, unauthenticated remote code execution) and CVE-2026-94482 (HIGH, denial of service), fixed in 16.4.1. They are accepted in `.trivyignore.yaml` only until 2026-12-31 because nothing is deployed.
- **Do:** bump `next` (and `eslint-config-next` if pinned alongside) in `apps/web/package.json` to 16.4.1 or later; run the web tests, Storybook build and a manual sign-in check; remove the three entries from `.trivyignore.yaml`.
- **Done when:** the `Dependencies (Trivy)` job passes without those entries. Rows: CC6.8, CC7.1.
- **Status (2026-12-11):** upgraded to 16.4.6 in the pull request `next-security-upgrade`. That release also carries the fixes for six MEDIUM advisories against 16.3.8 (cache disclosure in `use cache`, an SVG check bypass in image optimization, cookie exposure on Edge runtime routes), all fixed in 16.4.5. The web tests, production build, Storybook build and a local sign-in were checked on 16.4.6. The three entries were removed from `.trivyignore.yaml` on 2026-12-11 and the `Dependencies (Trivy)` job passes without them, with no new findings for 16.4.6. **Closed 2026-12-11.**

### SOC-APP-02 (P1, closed): Clear the HIGH dependency findings in the lockfile
- **Why:** 20 HIGH or CRITICAL findings with fixes, accepted until 2027-01-31: `body-parser`, `multer` (API, request denial of service), `ws`, `node-forge`, `cross-spawn` (Windows only), `mysql2`, `effect`, `deepmerge-ts`, `decode-uri-component`, `source-map-js`, `systeminformation`. Several come through dev tooling (Prisma, Storybook, Expo); the scan does not tell runtime from dev dependencies.
- **Do:** update the direct dependencies that pull them in; use `pnpm.overrides` in the root `package.json` only where no direct update exists, with a comment and a removal date. Remove each fixed entry from `.trivyignore.yaml`.
- **Done when:** no `SOC-APP-02` entries remain. Rows: CC6.8.
- **Status (2026-12-11):** all 20 entries removed; the `Dependencies (Trivy)` scan passes with none. No major bump was needed. How each was fixed:
  - Direct update: `@nestjs/platform-express` ^12.1.1 to ^12.6.3 (minor) brings `multer` 2.5.0 and `express` 5.3.0.
  - Overrides in `pnpm-workspace.yaml` (pnpm 12 reads overrides there, not from `package.json`; the reason and a review date sit in a comment above them): `body-parser` (2.4.0; `express` 5.3.0 still allows the old range), `cross-spawn`, `decode-uri-component`, `node-forge`, `ws` 7 and 8 and `source-map-js` (Expo, Metro, Next and Tailwind tooling; no direct update was tried for the Expo packages, which are on SDK 57, to keep lockfile churn small), `systeminformation` (OpenTelemetry host metrics; a direct bump would be a 0.x minor of `@opentelemetry/auto-instrumentations-node`), and `effect`, `mysql2`, `deepmerge-ts` (all inside the pinned Prisma 7.10.0 CLI and config package, which the API image does not ship).
  - `deepmerge-ts` moves from 7 to 8 (a major bump of a transitive package, used by `@prisma/config`). `prisma validate`, the API unit and end-to-end tests and the migrate image build were run against it; if Prisma's next release pins 7, drop the override.
  - Remove each override once its parent requires the fixed version itself, and by 2027-01-31 at the latest.

### SOC-APP-03 (P1, closed): Harden the API image
- **Why:** the image scan found Debian packages behind on security updates (util-linux, glibc, PAM, zstd, zlib) and 31 findings in the npm CLI that ships in `node:22-slim` but never runs. Security review INF-16 and INF-17 asked for a digest-pinned base and a read-only filesystem.
- **Do:** in `apps/api/Dockerfile`, pin `node:22-slim` by digest (Dependabot's Docker updates will bump it), `apt-get upgrade` the base in the `app` stage or move to a base that is current, delete npm and corepack from the runtime stage (`rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack`), and check the image still starts (the smoke test in `ci.yml`). Verify the RDS CA bundle download with a checksum (INF-18).
- **Done when:** the `API image scan and SBOM` job passes with no `SOC-APP-03` entries. Rows: CC6.8, CC7.1.
- **Status (2026-12-11):** all 36 entries removed; the image scan passes with none. In `apps/api/Dockerfile`: both `FROM` lines are pinned by digest with the tag kept in front ([ADR 0046](../adr/0046-base-images-pinned-by-digest.md)); the `app` stage runs `apt-get upgrade` and cleans the lists in the same layer (this alone cleared the util-linux, glibc, PAM, zstd and zlib findings, so the Node release stays 22.23.5); npm, npx and corepack are deleted from the `app` stage; the Prisma CLI for the `migrate` target is now installed in its own `prisma-cli` stage (which keeps npm) and copied in, so the migrate image has no npm either; the RDS CA bundle is fetched with `ADD --checksum`. The checksum was computed from the download on 2026-12-11 and is UNVERIFIED against a value published by AWS (none found). The `.nvmrc` check in `ci.yml` now strips the digest and fails if the base is not pinned. The read-only filesystem from INF-16 is not part of this ticket and remains open.
- **Closed 2026-12-11** together with SOC-APP-02: `.trivyignore.yaml` holds no entries.

### SOC-APP-04 (P1): Multi-factor authentication for staff
- **Why:** moderators and admins can suspend people and read reports and audit data. Cognito MFA is off for everyone ([ADR 0025](../adr/0025-ci-roles-detection-and-database-roles.md)), and sign-in is passwordless by email code, so a staff member's mailbox is the only factor.
- **Do (proposal, needs an ADR):** require staff to sign in with Google or Apple (both enforce their own MFA when the account has it on; UNVERIFIED that Cognito exposes which provider was used), or enable Cognito TOTP for users in a `staff` group. Enforce in `RolesGuard` that a staff request carries a token from a qualifying sign-in, else 403 with a clear code. Add a short session lifetime for the admin console (see SOC-APP-18).
- **Done when:** an e2e test shows a moderator token from email-code sign-in is refused on `/v1/admin/*`. Rows: CC6.1, CC6.3.

### SOC-APP-05 (P1): Let people download and correct their data
- **Why:** PIPEDA gives people a right to access their personal information, normally within 30 days (UNVERIFIED), and to have it corrected. Today this would be done by hand against the database.
- **Do:** `POST /v1/me/data-export` creates a job; the worker builds a JSON (and readable HTML) archive of the person's profile, events hosted and joined, saves, friends, communities, notifications, consents, reports they filed, and a list of the vendors that hold their data (from the vendor register), uploads it to a private S3 prefix with a short-lived presigned link, emails the link, and writes an audit row. Rate limit to one per day. Add a "request a correction" form that opens a support ticket for fields people cannot edit.
- **Done when:** e2e test of an export covering every table in `ACCOUNT_DELETION_COVERAGE` that is about the person; the privacy notice describes it. Rows: P5.1, P5.2, P6.7, P7.1.

### SOC-APP-06 (P1): Record acceptance of the terms and privacy notice
- **Why:** consent is recorded for sensitive interests and marketing email (`Consent`), but not for the terms and privacy notice at sign-up, so a change to the notice cannot be shown to have reached people.
- **Do:** add `terms` and `privacy_notice` to `ConsentPurpose` (or a separate `policy_acceptances` table) with the version accepted; record it in onboarding; when the version changes, ask again on next sign-in; show the history in settings.
- **Done when:** a migration, onboarding step, settings view and tests exist. Rows: P2.1.

### SOC-APP-07 (P1): Finish audit log integrity and retention
- **Why:** the app role cannot update or delete audit rows (ADR 0025), but the master user can, a `BEFORE TRUNCATE` trigger is missing (security review API-16), nothing ever purges old rows, and the log lives only in the database it is auditing.
- **Do:** add the truncate trigger in a migration; add a housekeeping step that deletes rows older than the retention period (2 years proposed, decided with OQ-5); ship each new row to CloudWatch Logs as a structured `audit` event (via the logger) so a copy exists outside the database under its own retention.
- **Done when:** tests for the trigger and purge; an `audit` log line per row. Rows: CC7.2, P4.2.

### SOC-APP-08 (P1, closed): Structured security events and error levels
- **Why:** the error alarm ([ADR 0043](../adr/0043-alarms-and-on-call-routing.md)) counts log lines at level 50 or above, so expected client errors must not log at that level; and failed sign-ins, refused staff actions, role changes and rate-limit hits should be countable.
- **Do:** log security events with a stable `event` field (`auth.token_invalid`, `authz.forbidden`, `role.granted`, `role.revoked`, `throttle.limited`, `account.deleted`, `data.exported`) at info or warn; make sure 4xx responses never log at error; document the event names so metric filters and alarms can be added in Terraform.
- **Done when:** a test asserts the event names; `infra/modules/environment/alarms.tf` can add filters for role changes. Rows: CC7.2, CC7.3.
- **Status (2026-12-11):** done in `apps/api/src/common/logging.ts`, shared by the API and the worker. Event names, levels, fields and a sample metric filter are in [logging-events.md](logging-events.md). Request logs use an explicit level function (5xx error, 4xx warn); a test asserts that 401, 403, 404 and 429 stay below 50 and a 500 is at 50; malformed JSON is rejected before the request logger and is not logged. `data.exported` is a reserved name: nothing writes it until SOC-APP-05 exists. No Terraform filter was added (a threshold is a decision for the on-call setup). The only role-change path in the app is the `grant-role` command, so that is where `role.granted` and `role.revoked` are written. **Closed 2026-12-11.** Pull request [#42](https://github.com/MFHuss/outpost/pull/42).

### SOC-APP-09 (P1, closed): Keep personal data out of logs
- **Why:** pino redacts only the authorization and cookie headers. Request bodies, query strings (`?email=`), invite tokens in URLs and error objects that include rows could carry personal data into CloudWatch, which has 90-day retention and wide read access.
- **Do:** extend `redact` in `apps/api/src/app.module.ts` (headers such as `x-forwarded-for` only if not needed; `req.query.token`, any `email`, `dateOfBirth`, `address` paths); strip invite tokens from logged URLs; add a test that logs a request containing each and asserts none appears. Do the same check for the worker's job logs and the web server.
- **Done when:** the test exists for API and worker. Rows: C1.1, CC6.7.
- **Status (2026-12-11):** done, with a different mechanism from the one proposed: pino's `redact` cannot change the logged URL, so a request serializer drops the query string, the `query` and `params` objects and the push token in the path, and `redact` covers `email`, `dateOfBirth`, `address`, `token`, `invite` and `password` up to three levels deep. Prisma error arguments are cut. `X-Forwarded-For` is kept on purpose. The test logs a request and a worker-style job failure carrying each secret and asserts none appears in the output. The worker had no redaction at all before; it now uses the same options. The web server was checked and logs no personal data. What is not covered is listed in [logging-events.md](logging-events.md#what-stays-out-of-logs). **Closed 2026-12-11.** Pull request [#42](https://github.com/MFHuss/outpost/pull/42).

### SOC-APP-10 (P2, closed): Scripted data check for the restore drill
- **Why:** the drill ([ADR 0042](../adr/0042-log-retention-immutability-and-backups.md)) restores and checks the instance but cannot query it, so the data check is manual.
- **Do:** a `node dist/cli/restore-check.js` command that connects to `DB_HOST`, verifies the schema version matches the latest migration, and prints row counts for the main tables (no row contents); run it from the drill workflow as a one-off ECS task with `DB_HOST` overridden to the drill instance (needs ECS run-task and the master secret for that role, added in `infra/modules/github-oidc/assurance-roles.tf`).
- **Done when:** the drill report includes the counts. Rows: A1.3.
- **Status (2026-12-16):** built. `node dist/cli/restore-check.js` (`apps/api/src/cli/restore-check.ts`) compares the newest finished row in `_prisma_migrations` with the newest migration folder in the image, refuses unfinished or rolled-back migrations, and prints one `RESTORE_CHECK` JSON line with row counts for thirteen main tables (exit 1 when the schema does not match). `scripts/compliance/restore-drill.sh` runs it between the restore and the delete, as a one-off task of the environment's migrate task definition (which already gets the master credentials from Secrets Manager at start) with `DB_HOST` set to the copy and the worker service's network settings, reads only that line from the task log, and adds the schema version and counts to the report; a drill without the data check now fails. It stays in the one workflow step because the script deletes the copy on exit. The restore drill role in `assurance-roles.tf` gained `ecs:DescribeServices` on the worker service, `ecs:RunTask` on the migrate family in the environment's cluster only, `ecs:DescribeTasks` and `ecs:StopTask` on that cluster's tasks, `iam:PassRole` on the migrate task's two roles to ECS tasks only, and `logs:GetLogEvents` on the migrate log group; it reads no secret. Known limit: IAM cannot restrict run-task overrides, so the role can run any command in the migrate task, which holds the master credentials; the trust (restore-drill.yml on main, inside the GitHub environment) is the control. Tests: `restore-check-report.spec.ts`, a `terraform test` run on the policy, and a dry run of the drill script against a fake `aws` command (`scripts/compliance/test-restore-drill.sh`, in the security workflow). The CLI was run against a local database. Open question: the counts land in the run summary and artifact, which are public in this repository. UNVERIFIED against real AWS: the drill copy taking the source's master password (true when the RDS-managed secret has not rotated since the restore point), the `ecs:cluster` condition on RunTask, and the task reaching the copy through the source's security groups. **Closed 2026-12-16** (code); the first real drill is the evidence.

### SOC-APP-11 (P3, closed): Tag length in the local field cipher
- **Why:** Semgrep `gcm-no-tag-length` on `LocalFieldCipher.decrypt` (`apps/api/src/privacy/field-cipher.ts`): a truncated ciphertext yields a short tag, which GCM accepts. Local development only (prod uses KMS), so low risk; the rule is excluded in `security.yml` until fixed.
- **Do:** pass `{ authTagLength: 16 }` to `createDecipheriv` and reject input shorter than 28 bytes; add a test; remove the `--exclude-rule` line.
- **Done when:** Semgrep passes with the rule on. Rows: CC6.8.
- **Status (2026-12-16):** done. `LocalFieldCipher` pins `authTagLength: 16` on both the cipher and the decipher and refuses input shorter than the 12-byte IV plus the 16-byte tag; a test cuts a ciphertext short and flips a tag bit. The `--exclude-rule` line is gone from `security.yml`, so the blocking Semgrep job runs the rule again. **Closed 2026-12-16.**

### SOC-APP-12 (P2, closed): A readiness check that covers the database
- **Why:** the load balancer checks `/health`, which does not touch the database, so a task that has lost its database connection stays in service.
- **Do:** add `/health/ready` that runs `SELECT 1` with a short timeout (and is excluded from request logs like `/health`); point the target group's health check at it in `infra/modules/environment/main.tf` once the endpoint ships.
- **Done when:** an e2e test and the Terraform change. Rows: A1.1, CC7.2.
- **Status (2026-12-11):** `/health` already ran `SELECT 1` when this ticket was written, so the premise was out of date; the gap was a timeout and a separate probe. `GET /health/ready` runs `SELECT 1` with a 2 second timeout and answers 503 on failure (one warn line, not error), and neither probe is written to the request log. The target group in `infra/modules/environment/main.tf` now checks `/health/ready`. `/health` is unchanged because the deploy smoke test and the load test use it. Follow-up for the owner: if `/health` should be a pure liveness check, drop its database query; nothing depends on it today except those two callers. **Closed 2026-12-11.** Pull request [#42](https://github.com/MFHuss/outpost/pull/42).
- **Update (2026-12-16):** changed by [ADR 0055](../adr/0055-shallow-liveness-check-for-the-load-balancer.md) (approved by Fahad): `/health` no longer queries the database and the target group checks it instead of `/health/ready`, because a database outage of about 45 seconds made ECS replace every task. `/health/ready` is unchanged and is now what the deploy smoke test and the load test wait for. Pull request [#59](https://github.com/MFHuss/outpost/pull/59).

### SOC-APP-13 (P1): Retention jobs for what is kept
- **Why:** OQ-5 decides how long account deletion keeps reports, moderation actions, past hosted events and the audit log. Once decided, nothing enforces it.
- **Do:** after OQ-5, add housekeeping steps for each kept table per the [retention schedule](policies/data-classification-and-retention.md#retention-schedule), including the private-place address after a finished event; log counts deleted.
- **Done when:** each row in the schedule marked "job" has one, with tests. Rows: CC6.5, C1.2, P4.2, P4.3.

### SOC-APP-14 (P1): Verify the database certificate everywhere, and switch to IAM auth
- **Why:** the migration task connects with `sslmode=require` and no CA verification (security review INF-15); the API still signs in as the master user until IAM auth ships ([ADR 0022](../adr/0022-app-database-role-with-iam-auth.md)).
- **Do:** `prisma.config.ts` uses `sslmode=verify-full` with the RDS bundle at `/opt/rds/global-bundle.pem`; implement `DB_AUTH=iam` in the API and worker; then set `db_auth = "iam"` per environment.
- **Done when:** both, deployed to staging. Rows: CC6.1, CC6.3, CC6.7.
- **Status (2026-12-11):** `DB_AUTH=iam` is implemented in the API and worker (`apps/api/src/prisma/database-connection.ts`; pull request [#43](https://github.com/MFHuss/outpost/pull/43)). UNVERIFIED against real RDS. Open: the `verify-full` change in `prisma.config.ts` (the migrate task), and setting `db_auth = "iam"` per environment. Not closed.
- **Status (2026-12-16):** the migrate task now verifies the certificate. `prisma.config.ts` cannot use the literal `sslmode=verify-full`: tried on 2026-12-16 with prisma 7.10.1 against a local Postgres, the schema engine reads it as `prefer` and connected both to a server without TLS and to one whose certificate came from another CA. It also trusts only the first certificate of an `sslcert` file, which rules out the RDS bundle there. So the URL uses `sslmode=require&sslaccept=strict` (chain and host name checked) and the config sets `SSL_CERT_FILE=/opt/rds/global-bundle.pem` for the engine, which then uses every root in the bundle. Checked in a Linux container with a two-root bundle: `migrate status` and `db execute` connect with the right root in second place and fail on a wrong host name or a missing root. Local and CI databases still come from `DATABASE_URL`, untouched. Unit test: `apps/api/src/config/prisma-config.spec.ts`. UNVERIFIED against real RDS. Still open: setting `db_auth = "iam"` per environment, and deploying both to staging. Not closed.

### SOC-APP-15 (P2, closed): Route authorization inventory test
- **Why:** the deny-by-default guard is good; a test that lists every route and its access rule makes an accidental `@Public()` visible in review and gives auditors a current inventory.
- **Do:** generate a table of method, path, auth mode (public, optional, signed-in, role) from the Nest router at test time and compare to a committed snapshot.
- **Status (2026-12-11):** the table is [route-inventory.md](route-inventory.md), compared with the application by `apps/api/src/route-inventory.spec.ts`. It is a committed table rather than a `vitest` snapshot so that nothing updates it quietly: the failure message names each route that has no row and prints the row to add. It also fails for a role-gated route without `RolesGuard`. **Closed 2026-12-11.** Pull request [#42](https://github.com/MFHuss/outpost/pull/42).
- **Done when:** the snapshot is committed and fails on change. Rows: CC6.1, CC8.1.

### SOC-APP-16 (P2, closed): Mobile security review
- **Why:** the December security review did not cover `apps/mobile`.
- **Do:** check token storage (secure store, not async storage), deep link handling for the auth callback, logging of personal data, certificate validation, push token handling and what is cached on the device; record findings like the December review.
- **Done when:** a review document and tickets. Rows: CC6.1, CC6.7, CC4.1.
- **Status (2026-12-11):** done in [#40](https://github.com/MFHuss/outpost/pull/40): [mobile-review-2026-12.md](../security/mobile-review-2026-12.md). No Critical or High findings; 3 Medium, 10 Low, 5 Info. Static review only: nothing was run on a device or simulator. Fixed in the same pull request with unit tests: MOB-1 (query cache cleared on every session end, not only sign-out) and MOB-4 (https-only check on community chat links). The rest are SOC-APP-21 to SOC-APP-24. **Closed 2026-12-11.**

### SOC-APP-17 (P1, with M3): Payments scope and fraud controls
- **Why:** payments are being built now. SOC 2 does not cover card data, but PCI DSS does; using only Stripe-hosted fields keeps Outpost in the smallest self-assessment (SAQ A; UNVERIFIED).
- **Do (for the payments work):** never let card numbers touch Outpost servers or logs; verify webhook signatures and process each event once; turn on Stripe Radar rules for the launch; payout holds per [ADR 0014](../adr/0014-host-payout-timing.md); record money movements in the audit log; add fraud scenarios to the risk register.
- **Done when:** a short PCI scope note in `docs/architecture/payments.md` and webhook tests. Rows: CC3.3, CC6.1.

### SOC-APP-18 (P2): Admin console session limits
- **Do:** a shorter idle timeout for staff sessions in the web app, and a fresh sign-in before destructive actions (suspend, delete content, grant role).
- **Done when:** tests for both. Rows: CC6.1, CC6.3.
- **Status (2026-12-16):** built, design in [ADR 0054](../adr/0054-staff-session-limits-and-recent-sign-in.md) (Proposed). The API reads the ID token's `auth_time`: `RolesGuard` refuses any staff route 12 hours after sign-in and suspending or removing content (which cancels an event) 10 minutes after, with `403 recent_sign_in_required`, failing closed when the claim is missing. The web console locks after 15 minutes without use (`proxy.ts`) and offers a fresh sign-in (`prompt=login`). Grant role has no route (operator command), so nothing to cover. Tests: `security.e2e-spec.ts` (SOC-APP-18), `recent-sign-in.spec.ts`, `proxy.test.ts`. UNVERIFIED against a live Cognito pool: that ID tokens carry `auth_time`, that a refresh keeps it, and that managed login honours `prompt=login`. Not closed until checked on the dev pool.

### SOC-APP-19 (P1): Privacy notice, contact and breach notice copy in the apps
- **Do:** link the privacy notice and terms from sign-up, settings and the web footer; add a privacy contact (address from SOC-ORG-08); prepare the email template for notifying people of a breach (wording in [runbooks/breach-notification.md](runbooks/breach-notification.md#notice-to-affected-people)), following the copy rules (no em dashes).
- **Done when:** links shipped on web and mobile; template in the email package. Rows: P1.1, P6.6, P8.1.

### SOC-APP-25 (P2, closed): Count refused tokens against the rate limit
- **Why:** `AuthGuard` runs before the throttler (the throttler keys on the user the guard loads, T01), so a request with an invalid token is refused before it is counted. Each one writes two log lines (the `auth.token_invalid` event and the request line) and costs a signature check, with no limit. Requests that match no route or fail body parsing are equally uncounted. Found in the review of PR #42 (2026-12-11).
- **Do:** count refusals by client address, either by incrementing the throttler's storage from `AuthGuard` before it throws (a small per-address bucket such as 30 a minute, then 429) or by a second throttler guard ahead of `AuthGuard` that keys on the address alone and only for requests that carry a token. Test that the 31st bad token from one address in a minute gets 429, and that a different address and a valid token are unaffected. Consider a WAF rate rule as the cheaper layer.
- **Done when:** that test exists. Rows: CC6.1, CC7.2.
- **Status (2026-12-16):** done with the first option. `AuthGuard` records each refused token in the throttler's storage under the client address (`RefusedTokenLimiter` in `apps/api/src/auth/throttle.ts`, 30 a minute); from the 31st it answers 429 with `Retry-After` and writes `throttle.limited` (`reason: refused_token`) instead of `auth.token_invalid`. The address is `req.ip`, which honours `TRUST_PROXY_HOPS`, so behind the load balancer it is the caller and a forged `X-Forwarded-For` entry does not change it. Only refusals are counted and the token is still checked first, so a valid token from an address over the limit still works: people behind a shared address (an office, a campus, a carrier NAT, the web server's outbound addresses) are never locked out by someone else's bad tokens; the worst case is a 429 instead of a 401 for their own expired token until the minute passes. The web and mobile clients end a session only on a 401, so in that minute they show an error instead of sending the person to sign in again. Not changed: a bad token on an optional-auth route is still treated as anonymous and counts against the per-address route limit; requests with no token, no matching route or a malformed body are still uncounted by the app and are left to the WAF's per-address rate rule (`infra/modules/waf`). The count is in memory, so per API task. Tests: `throttle.spec.ts` and `security.e2e-spec.ts` (the 31st bad token is a 429, a valid token from the same address and a bad token from another address are unaffected). **Closed 2026-12-16.**

### SOC-APP-20 (P2): Vercel configuration as evidence
- **Do:** pin the web functions' region to the closest available to Calgary (Vercel region list UNVERIFIED; no Canadian region known), confirm Vercel's own Git deployments are off, record the project's environment variable names (not values) and team members in the access review, and decide whether to add a log drain with retention.
- **Done when:** the settings are recorded in the vendor register and access review. Rows: CC6.2, CC9.2.

### SOC-APP-21 (P1): Mobile session end on shared phones
- **Why:** mobile review MOB-2 and MOB-3 ([mobile-review-2026-12.md](../security/mobile-review-2026-12.md)). A suspended person gets an endless retry screen with no sign-out, and a phone keeps receiving the last person's notifications when the push token DELETE fails at sign-out or the session ends without one.
- **Do (suspended screen, as decided in OQ-14 on 2026-12-11):**
  - In `apps/mobile/src/app/(tabs)/_layout.tsx`, when `useMe()` fails with the code `account_suspended` (403 from `AuthGuard`), render a suspended screen instead of the retry state. Put the decision in a pure, unit-tested helper (for example `meErrorScreen(code)` returning `suspended`, `retry` or `none`).
  - The screen shows, and nothing else: a plain statement that the account is suspended; **no reason** for the suspension; a link to the community guidelines that opens `${config.webUrl}/help/guidelines` with `expo-web-browser`; a sign-out button that runs the normal `signOut`; and an appeal contact.
  - The appeal contact is the support email, which is not chosen yet (open question "Support contact"). Read it from `EXPO_PUBLIC_SUPPORT_EMAIL` (add the name, empty, to `.env.example`). While it is empty the screen shows **no address and no placeholder** for one. Once it is set, show it as a `mailto:` link.
  - New copy goes in `packages/i18n/locales/en.json` under `suspended.*` and must pass `pnpm check:copy` and Vale.
  - Trap: the API refuses every request from a suspended user, including `DELETE /v1/me/push-tokens`. Sign-out's push unregister therefore returns `failed` here. That is acceptable, because the notifier sends nothing to non-active users. The Cognito revoke and local clear must still run.
- **Do (push on session end):** in `src/lib/push.ts`, keep the stored token when the DELETE fails, and offer a retry on the settings screen. On every session end, also stop the device side (for example `Notifications.unregisterForNotificationsAsync()`, so that Expo reports `DeviceNotRegistered` and the worker deletes the row; UNVERIFIED). `registerIfPermitted` already registers again on the next sign-in. Move the push token calls in `src/lib/api.ts` to the typed client (MOB-18).
- **Done when:**
  - unit tests cover the error-to-screen helper (including that `account_deleted` and network errors do not show the suspended screen) and the unregister decision;
  - the screen has been checked once on a development build, with and without `EXPO_PUBLIC_SUPPORT_EMAIL`.
  - Rows: CC6.1, CC6.2, C1.1.
- **Status (2026-12-11):** code and unit tests done. Not run on a device or simulator, so the development-build check above is still open. Push unregister retries three times (not on a 401 or 403 refusal), keeps the stored token when it fails, and `stopDeviceSide()` runs on every session end. On the settings screen a failed unregister keeps the session and offers "Try again" or "Sign out anyway"; a refusal goes straight through, so the suspended screen's sign-out never stops at that prompt. **Code done 2026-12-11; open until the device check.**

### SOC-APP-22 (P1): Mobile release build guard rails
- **Why:** mobile review MOB-5, MOB-10, MOB-11 and MOB-13. A release build silently falls back to local auth and accepts an `http://` API URL; permissions and backup rules are plugin defaults; raw error objects go to the system log; Keychain items are not limited to this device.
- **Do:** outside `__DEV__`, refuse local mode and non-https API and web URLs with a clear failure screen (a pure helper next to `resolveApiUrl`); after the first `expo prebuild`, record the merged Android permissions and set an explicit `android.permissions` list, drop calendar permissions if the system form needs none, and confirm secure storage is excluded from backups; a release logger that drops error objects, plus a lint rule against bare `console`; `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY` on secure store reads and writes. Add update code signing when EAS Update is introduced (MOB-15).
- **Done when:** unit tests for the URL and auth-mode check and the logger; the prebuild findings written into [mobile.md](../architecture/mobile.md). Rows: CC6.1, CC6.7, CC6.8, C1.1.

### SOC-APP-23 (P2): Mobile sign-in parity with the web
- **Why:** mobile review MOB-6 and MOB-12. The web added an OIDC nonce and revokes the refresh token on the under-18 path (WEB-2, WEB-3); mobile does neither. Universal links will claim the whole web domain unless the association file narrows it.
- **Do:** send a random nonce and check the ID token's `nonce` claim in `apps/mobile/src/lib/auth.ts`; revoke before clearing in `src/app/onboarding/age.tsx`; when the domain exists, serve `/.well-known/apple-app-site-association` from the web with `/e/*` only and pin it with a web test; consider an https redirect URI for Cognito once App Links and universal links verify.
- **Done when:** unit tests for the nonce check; the association file test. Rows: CC6.1.

### SOC-APP-24 (P2): What the phone shows outside the app
- **Why:** mobile review MOB-7, MOB-8 and MOB-9. Lock screen banners carry event titles and names, including events with a sensitive-category tag; the private interests card appears in the app switcher and screenshots; pushes can be sent without an Expo access token.
- **Do (lock screen text, as decided in OQ-15 on 2026-12-11):**
  - In `apps/api/src/worker/notifier.ts`, a push about an event that has any tag with `Tag.isSensitive = true` (culture, faith, identity and language tags; [ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md)) gets a generic title and body. The text contains no event title and no person's name, for example "Outpost" and "An event you're going to has changed".
  - This covers every push that names an event: the ones sent through `notify()` (join requests and decisions, joins, cancellation, changes, reminders) and the `notifyPlain()` calls for `invited`, `community_event` and `after_event`.
  - The push `path` is unchanged, so a tap still opens the event. Inbox rows and emails are unchanged; this decision covers pushes only.
  - Every other push keeps its full text.
  - Add one helper that answers "is this event sensitive" (one query on `event_tags` joined to `tags`), and generic message keys in `packages/i18n/locales/en.json` (copy rules apply).
  - **Not in this ticket:** the later setting for generic previews on every push.
- **Do (screen privacy):** while the private interests card is on screen, cover the app when it is backgrounded and block capture on Android (`FLAG_SECURE`). Leave capture allowed on event pages. Library choice UNVERIFIED.
- **Do (push sender):** in `apps/api/src/config/env.ts`, require `EXPO_ACCESS_TOKEN` when `APP_ENV` is staging or prod, and keep it in Secrets Manager. Turn on Expo's push security setting when the project is created (setting name UNVERIFIED).
- **Done when:**
  - a notifier test shows a reminder and an invite for an event with a sensitive tag carrying the generic text and the event path, and the same for an event without one carrying the full text;
  - a config test shows the token is required in staging and prod;
  - the screen cover has been checked on a development build.
  - Rows: CC6.7, C1.1, P4.1.
- **Status (2026-12-11):** code and tests done. Every push that names an event is composed in `Notifier.notify()` (including `invited`, `community_event` and `after_event`, which go through `notify()` with `pushOnly`, not `notifyPlain()`); `notifyPlain()` pushes name no event. The helper is `apps/api/src/notifications/push-text.ts`. Tests: `apps/api/test/worker.e2e-spec.ts` (ten push kinds, with and without a sensitive tag) and `apps/api/src/config/env.spec.ts`. The paid-event kinds from the payments PRs need the same rule when they land. The private interests card uses `expo-screen-capture` (Android capture block, iOS switcher blur). Not run on a device or simulator, so the cover check is open, and `EXPO_ACCESS_TOKEN` still has to be declared in `app_secrets` (api and worker) before the first staging or prod apply, and Expo's push security turned on when the project exists. **Code done 2026-12-11; open until the device check and the Expo setup.**

## Infrastructure and CI tickets

| Ticket | Priority | Work | Why not done yet | Rows |
|---|---|---|---|---|
| **SOC-INF-01** | P2 | Copy RDS automated backups to `ca-central-1` (`aws_db_instance_automated_backups_replication`, needs a second provider) and, once an AWS Organization exists, to a separate backup account with AWS Backup Vault Lock | Needs a provider alias in every environment root and a second account; data must stay in Canada, which both regions satisfy | CC7.5, CC9.1, A1.2 |
| **SOC-INF-02** | P2 | Multi-AZ RDS in prod (`db_multi_az = true`) | Roughly doubles the database cost; a launch decision (security review INF-15) | A1.2 |
| **SOC-INF-03** | P2 | AWS Config recorder with a small set of managed rules (encrypted volumes, public buckets, root MFA, CloudTrail on) and Security Hub foundational checks | Cost; the monthly evidence checks cover the same ground until an audit period starts ([ADR 0025](../adr/0025-ci-roles-detection-and-database-roles.md)) | CC7.1 |
| **SOC-INF-04** | P2 | EventBridge rules in `us-east-1` for IAM changes and console sign-ins (root, failed, without MFA) | Global events arrive in us-east-1 (UNVERIFIED); needs a second provider in bootstrap | CC7.2 |
| **SOC-INF-05** | P3 | ECS service autoscaling on CPU and request count | Fixed counts are fine at launch volume | A1.1 |
| **SOC-INF-06** | P2 | Outside-in uptime check (CloudWatch Synthetics canary or an external monitor) and a public status page | Needs the public domain | A1.1, CC2.3 |
| **SOC-INF-07** | P2 | Evidence store: an S3 bucket with Object Lock in a separate account for monthly bundles and drill reports | Needs the second account; until then bundles are filed in the private companion repository | CC4.1 |
| **SOC-INF-08** | P3 | ALB and CloudFront access logs | Cost; WAF and flow logs cover the need for now (checkov skip CKV_AWS_91) | CC7.2 |
| **SOC-INF-09** | P2 | CodeQL and SARIF upload of Semgrep and Trivy results to the Security tab | Free only once the repository is public (UNVERIFIED) | CC6.8 |
| **SOC-INF-10** | P3 | An SBOM attached to each released image in ECR (BuildKit attestations in `deploy.yml`) | The deploy has never run; SBOMs from `security.yml` cover each commit meanwhile | CC8.1 |

## Owner tickets

| Ticket | Priority | What | Rows |
|---|---|---|---|
| **SOC-ORG-01** | P1 | Read, adjust and approve the [policies](policies/README.md) (record the date in each); have everyone with access acknowledge them; repeat yearly | CC1.1, CC1.3, CC2.2, CC5.3 |
| **SOC-ORG-02** | P1 | Apply GitHub settings: run `scripts/github/apply-rulesets.sh`; create the `dev`, `staging` and `prod` environments with `main`-only deploys and a required reviewer on staging and prod; turn on secret scanning with push protection, Dependabot alerts and security updates; set the default workflow token to read-only (checklist in [infra/README.md](../../infra/README.md#settings-to-make-by-hand)) | CC8.1 |
| **SOC-ORG-03** | P1 | When the AWS accounts exist: IAM Identity Center with MFA (hardware key or passkey) for every person, no IAM users, root with MFA and no keys; MFA on GitHub, Vercel, Stripe, Expo, Google, the domain registrar and the email provider | CC6.2, CC6.3 |
| **SOC-ORG-04** | P2 | Oversight: a twice-yearly security and privacy review with an outside adviser (or board, once there is one), minuted and filed | CC1.2 |
| **SOC-ORG-05** | P2 | People controls: background check for anyone with prod access; yearly security and privacy training (free courses are fine) with a record; laptop checks (disk encryption, screen lock, updates) at each access review | CC1.4, CC6.4 |
| **SOC-ORG-06** | P1 | Vendors: accept or sign each vendor's data processing terms, download their SOC 2 reports (AWS Artifact, Vercel, Stripe, GitHub, Google, Expo; availability UNVERIFIED) into the private repository, and fill the review dates in the [vendor register](vendor-register.md) | CC9.2, P6.4, P6.5 |
| **SOC-ORG-07** | P1 | Choose an on-call tool and set `oncall_endpoint_secret_arn` ([ADR 0043](../adr/0043-alarms-and-on-call-routing.md)); run the first incident tabletop using [runbooks/breach-notification.md](runbooks/breach-notification.md) | CC7.2, CC7.4 |
| **SOC-ORG-08** | P1 | Privacy: name the Privacy Officer (PIPEDA accountability principle; Alberta PIPA requires a designated person, UNVERIFIED), set up a privacy inbox, publish a privacy notice and terms (legal review recommended), and decide OQ-5 retention periods | P1.1, P4.1, P6.1, P8.1 |
| **SOC-ORG-09** | P2 | Cyber insurance quote, covering breach response costs | CC9.1 |
| **SOC-ORG-10** | P2 | Pick an audit firm for a readiness assessment once prod has users; decide Type I timing; reconsider a compliance platform then ([ADR 0040](../adr/0040-soc2-readiness-programme.md)) | CC4.1 |
| **SOC-ORG-11** | P1 | Generate an age key pair for evidence (`age-keygen`), keep the private key offline (password manager), and set `EVIDENCE_AGE_RECIPIENT`; create `EVIDENCE_GITHUB_TOKEN` | CC4.1 |
| **SOC-ORG-12** | P2 | Confirm whether Quebec Law 25 and CASL apply, and to what | P1.1, P2.1 |
