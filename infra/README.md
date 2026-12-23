# Infrastructure

Terraform for Outpost's AWS infrastructure ([ADR 0001](../docs/adr/0001-aws-and-terraform.md)). *As of 2026-09-30 nothing here has been applied: there is no AWS account yet. Every root passes `terraform validate`, and the offline tests pass with a mocked provider.*

## Layout

```
infra/
  bootstrap/            once per AWS account: state bucket, GitHub OIDC, CI roles (local state first)
  envs/
    dev/                the shared development environment (built out fully)
    staging/            same modules, not applied yet
    prod/               same modules, not applied yet
  modules/
    environment/        one whole environment, composed from the modules below
    network/            VPC, 2 AZs, public + private subnets, S3 gateway endpoint, no NAT
    ecr/                image repository (scan on push, lifecycle policy)
    ecs-cluster/        ECS cluster (Fargate, Fargate Spot)
    ecs-service/        generic Fargate service or one-off task (API, worker, migrate)
    alb/                internet-facing ALB (HTTP until a certificate exists)
    waf/                optional AWS WAF web ACL for the ALB
    rds/                Postgres 17 (PostGIS enabled by migration)
    cognito/            user pool, optional Google and Apple, public web client
    queues/             SQS queues with DLQs and alarms
    scheduler/          EventBridge Scheduler group and delivery role
    s3-media/           media bucket, CORS uploads, optional CloudFront
    map-tiles/          PMTiles map tiles on S3 + CloudFront (off by default)
    github-oidc/        GitHub Actions OIDC provider, CI roles, permissions boundary
    account-security/   CloudTrail and GuardDuty (used by bootstrap)
  .tflint.hcl
```

The three environment roots are thin: each calls `modules/environment` and differs only in a `locals.settings` block and its variables. State for each root lives in the S3 bucket of the account it deploys to, with S3-native locking (`use_lockfile`, Terraform 1.10 or later).

## Versions

- Terraform `>= 1.10` (CI pins 1.16.4).
- AWS provider `~> 6.0`, locked to 6.66.0 on 2026-09-30. Lock files in `bootstrap/` and `envs/*` hold hashes for linux (amd64, arm64), windows (amd64) and macOS (amd64, arm64).

## Design choices

- **No NAT gateway** ([ADR 0012](../docs/adr/0012-workers-on-fargate.md)). API and worker tasks run in public subnets with public IPs. The API security group accepts traffic only from the ALB; the worker accepts none. RDS sits in private subnets with no internet route and accepts only the API and worker security groups. Interface VPC endpoints are skipped because, at about US$7 to 8 per AZ per month each (UNVERIFIED), the set the tasks need would cost more than a NAT gateway. The S3 gateway endpoint is free and is created.
- **One Dockerfile, two images** (2026-12-06). The API (`node dist/main.js`) and the worker (`node dist/worker.js`) run the slim `runtime` image, `<sha>`, with no Prisma CLI. The one-off migration and seed task runs `<sha>-migrate` (`--target migrate`), which adds the Prisma CLI under `/opt/migrate`. It applies migrations and then creates the app's database role, as the master user. Both images are pushed to the same ECR repository by the deploy workflow; CI builds both and reports their sizes.
- **Secrets never in code.** Terraform creates empty Secrets Manager secrets (`outpost/<env>/app/...`); values are set by hand. RDS generates and stores its own master password. Non-secret config is written to SSM Parameter Store under `/outpost/<env>/config/` and passed to the containers as plain environment variables.
- **Deploys go through Terraform.** A release sets `image_tag` (the git SHA) and runs `terraform apply`, so the task definition in state always matches what runs.
- **Tags.** Every resource gets `Project=outpost`, `Environment=<env>` and `ManagedBy=terraform` from the provider's `default_tags`.
- **Photos are moderated before they are served.** Browsers upload to `uploads/<id>` in the media bucket with a presigned `PUT` URL from the API. The worker checks each upload with Amazon Rekognition in `us-west-2`, because no Canadian region offers the check (`media_moderation_region`, [ADR 0063](../docs/adr/0063-photo-checks-in-another-region.md)), copies approved ones to `public/<id>.<ext>` and deletes the upload. CloudFront's origin path is `/public` and the bucket policy lets it read only `public/*`, so nothing unmoderated can be served. See [modules/s3-media](modules/s3-media/README.md).
- **Sensitive fields are encrypted in the app** with a customer managed KMS key per environment (`alias/outpost-<env>-fields`, automatic rotation on), for private identity interests ([ADR 0008](../docs/adr/0008-identity-tags-and-sensitive-data.md)). Only the API task role may use it, and only with the encryption context `purpose=sensitive_interests`. Scheduling the key for deletion makes that data unreadable once the window (`field_key_deletion_window_days`: 7 in dev and staging, 30 in prod) ends.
- **ARM64 tasks** (Graviton), which cost less per vCPU (UNVERIFIED). CI must build `linux/arm64` images, or set `cpu_architecture = "X86_64"`.

## First-time setup (once the AWS account exists)

1. **AWS Organization and accounts.** In a new management account, create an AWS Organization and member accounts `outpost-dev` (and `outpost-staging`, `outpost-prod` when the [environment strategy](../docs/open-questions.md) says so). Turn on IAM Identity Center, create an administrator permission set, and require MFA. Bootstrap turns on CloudTrail and GuardDuty per account; if you set them up organization-wide instead, set `enable_account_security = false`.
2. **Enable and check the region.** Checked against the AWS pages linked here on 2026-12-22.
   - **ca-west-1 is an opt-in Region.** It is off in a new account and nothing can be created in it until it is enabled, in each account: console, Account, AWS Regions, or `aws account enable-region --region-name ca-west-1`. That takes a few minutes and sometimes hours ([Enable or disable AWS Regions](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html)).
   - Cognito and EventBridge Scheduler were checked as available in ca-west-1 on 2026-09-29. SES ([endpoints](https://docs.aws.amazon.com/general/latest/gr/ses.html), API only: no SMTP and no receiving) and WAF ([endpoints](https://docs.aws.amazon.com/general/latest/gr/waf.html)) are there too.
   - **Rekognition is not in ca-west-1, and in ca-central-1 it has face operations only, not `DetectModerationLabels`** ([endpoints](https://docs.aws.amazon.com/general/latest/gr/rekognition.html)). So no Canadian region can moderate photos, and `region = "ca-central-1"` does not fix it. The worker sends each photo to Rekognition in `us-west-2` instead (`media_moderation_region`, [ADR 0063](../docs/adr/0063-photo-checks-in-another-region.md)); the bucket stays where it is.
   - **A Cognito user pool in ca-west-1 sends its email through SES in ca-central-1**, not ca-west-1 ([Cognito email Regions](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html#user-pool-email-developer-region-mapping)). See [modules/cognito](modules/cognito/README.md) before setting `cognito_ses_email`.
   - Fargate on ARM64: the ECS guide lists no exclusion for ca-west-1 ([64-bit ARM workloads](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ecs-arm64.html)); UNVERIFIED until a task has started there.
3. **Bootstrap each account** with your Identity Center credentials, using local state for the first apply. Follow [bootstrap/README.md](bootstrap/README.md).
4. **Migrate the bootstrap state** into the bucket it created (same README).
5. **Configure GitHub.**
   - Repository variables: `AWS_PLAN_ROLE_ARN`, `TF_STATE_BUCKET`, `AWS_REGION` (from the dev account's bootstrap outputs; only dev has a plan role). The plan job in `.github/workflows/terraform.yml` stays skipped until `AWS_PLAN_ROLE_ARN` is set.
   - Environments `dev`, `staging`, `prod`, each limited to `main`, with required reviewers on staging and prod, and `AWS_APPLY_ROLE_ARN` set on each.
   - Secret scanning and push protection on ([ADR 0015](../docs/adr/0015-public-repository.md)).
6. **Apply dev** (desired counts stay 0, so no image is needed yet). See [envs/dev/README.md](envs/dev/README.md). Set `cognito_domain_prefix` in `TFVARS` for every environment: web and mobile sign-in both go through the Cognito hosted domain, and the web app's `COGNITO_DOMAIN` comes from it. It is not only for Google and Apple. The domain uses managed login with a default branding style, which the email code needs ([modules/cognito](modules/cognito/README.md)).
7. **Fill in the app secrets** listed in the `app_secret_names` output. `envs/staging` and `envs/prod` declare `EXPO_ACCESS_TOKEN` (push notifications, for the api and the worker) because the API refuses to start there without it (mobile review MOB-9). Terraform creates that secret empty: **put the value in Secrets Manager by hand** (console, or `aws secretsmanager put-secret-value --secret-id outpost/<env>/app/expo-access-token --secret-string <token>`) before the first task starts, or the task will not start. The token comes from the Expo account's access tokens page (exact steps UNVERIFIED against Expo's docs). Other secrets are added to `app_secrets` when their milestone needs them; a task will not start while a secret it references has no value.
   - Optional, `VISITOR_ADDRESS_SECRET` ([ADR 0058](../docs/adr/0058-visitor-address-behind-the-web-server.md)), so the API's limits count each web visitor instead of Vercel's addresses. Three applies of `visitor_address_secret` in `TFVARS`: `created` (Terraform makes the empty secret, no task reads it), then put a random value of at least 32 characters in it (`openssl rand -base64 48`) and the same value in Vercel's `VISITOR_ADDRESS_SECRET`, with `VISITOR_ADDRESS_ENV` set to that environment's name, then `on` (the API reads it). Never `on` before the value is there: a task does not start while a secret it references is empty. **To turn it off, go back to `created`, not `off`:** `off` deletes the secret, and its recovery window (up to 30 days) blocks creating it again. A change to a Vercel variable applies only to a new deployment, so redeploy the web app after setting or changing it. Dev and staging are both Vercel previews and share one Preview variable set unless custom environments are available (UNVERIFIED), so only the environment named in that set can use it from the web. Before turning it on in prod, check on staging that a request with a made-up `x-real-ip` is logged with the real address as `clientIp` (UNVERIFIED that Vercel overwrites it). A wrong secret, environment or clock shows as an `Ignored the x-outpost-visitor header (...)` warning in the API log.
8. **Push the first image, run migrations and scale up** with the deploy workflow (see [Deploying](#deploying)), or by hand:
   - build the backend image for `linux/arm64`, tag it with the git SHA and push it to `ecr_repository_url`;
   - set `image_tag` and apply, then run the command in the `migrate_run_task_command` output;
   - set `api_desired_count = 1`, apply, then check `<api_url>/health`;
   - once an SES identity is verified, replace the `email_from` placeholder with that sender, then set `worker_desired_count = 1` and apply. The worker refuses to start without a real `EMAIL_FROM`, so Terraform refuses a worker count above 0 while `email_from` is unset or still on `example.invalid`.
   - **Take SES out of the sandbox** in each account and region before real people or venues are emailed: request production access for SES in the console (Account dashboard) and wait for AWS to approve it. A new SES account starts in the sandbox, where it accepts mail only for verified addresses (UNVERIFIED against AWS's docs and the console). Until then the worker can send only to addresses you have verified yourself, so test with your own. Mail to anyone else is rejected, the worker retries it and it ends in the notifications dead-letter queue, which raises the DLQ alarm. The same limit applies to Cognito email codes once `cognito_ses_email` is set. Do this before the first non-test use, because approval is not instant (how long is UNVERIFIED).
9. **Later, as accounts and domains appear:**
    - domain in Route 53 and an ACM certificate: set `certificate_arn` and `api_domain_name` (the ALB then serves HTTPS and redirects HTTP). Staging and prod will not plan without both;
    - SES identity verified: set `cognito_ses_email` (turns on email one-time codes), `email_from` (app email from the worker; required before the worker runs, see step 8) and `ops_email` (where the worker sends report alerts; it needs `email_from`). In ca-west-1 that is two identities for the same sender: one in ca-west-1 for `email_from` and one in ca-central-1 for `cognito_ses_email`, each Region with its own sandbox to leave (step 8);
    - Stripe account: set `payments` in `TFVARS`, in three applies like `visitor_address_secret`. `created` makes the empty secrets `outpost/<env>/app/stripe-secret-key` and `stripe-webhook-secret`; put the values in by hand; then `stripe` gives both to the API and the worker and sets `PAYMENTS_PROVIDER=stripe`. Never `stripe` before both values exist. The webhook endpoint to register in Stripe is `<api_url>/v1/payments/webhook`; the events it handles are listed in [docs/architecture/payments.md](../docs/architecture/payments.md). Stripe needs a public https address for it (UNVERIFIED whether test mode accepts plain http), so dev needs `certificate_arn` and `api_domain_name` first. The web app needs `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (see [Vercel](#vercel)). Until `stripe`, `PAYMENTS_PROVIDER` is `none` and paid events are off. Optional, once `payments` is `stripe`: `stripe_connect_webhook`, in the same three applies (`created`, put the value in `outpost/<env>/app/stripe-connect-webhook-secret`, then `on`), for the second Stripe endpoint that sends events of hosts' payout accounts; without it a host presses "Check again" after payout set-up ([docs/architecture/payments.md](../docs/architecture/payments.md)). The fee and the payout timings come from the app's defaults unless `payment_settings` in `TFVARS` gives them (the default fee, 10%, is a placeholder until the fee is decided);
    - Google Maps Platform key (Places API): set `places` in `TFVARS`, in the same three applies. `created` makes the empty secret `outpost/<env>/app/google-maps-api-key`; put the key in by hand; then `google` gives it to the API. Until then venue search looks only in the API's own database, which a deploy leaves empty (the sample venues are seeded only with `--dev`), so a host finds no venue. Restrict the key to the Places API in the Google console (menu names UNVERIFIED);
    - Google OAuth client or Apple developer account: store the secret in Secrets Manager under `outpost/<env>/idp/...` and set `google_identity_provider` / `apple_identity_provider` (these also need `cognito_domain_prefix`, which every environment needs anyway, see step 6);
    - WAF is on by default in staging and prod; `enable_waf = true` turns it on in dev. Its per-IP rate rule blocks above `waf_rate_limit_per_5_minutes` (default 2000) requests per 5 minutes. The web app calls the API from its own server, so many visitors can share a few source addresses (how many Vercel uses is UNVERIFIED): raise the setting if real traffic is blocked. Exempting requests that carry a shared secret from the web server needs a web and API change and is not done yet.

## Settings to make by hand

Terraform and the workflows cannot set these. Tick them off when the accounts exist. GitHub menu names are UNVERIFIED.

**GitHub, repository** (Settings)

- [ ] Rulesets: run `scripts/github/apply-rulesets.sh` (dry run), then `APPLY=1 scripts/github/apply-rulesets.sh`. The rules are in [`.github/rulesets/`](../.github/rulesets/) and the reasons in [ADR 0044](../docs/adr/0044-evidence-collection-and-repository-controls.md). Requiring Code Owner review stays off while the only owner is also the only author (GitHub does not let you approve your own pull request).
- [ ] Actions, General: allow only actions pinned to a full commit SHA if the option is offered; set the default `GITHUB_TOKEN` to read-only.
- [ ] Code security: secret scanning, push protection, Dependabot alerts and Dependabot security updates on.
- [ ] Evidence and restore drill settings (see [Audit controls](#audit-controls-soc-2-readiness)).

**GitHub, environments** (Settings, Environments)

- [ ] `dev`, `staging`, `prod`, each with deployment branches limited to `main`.
- [ ] `prod` and `staging`: required reviewers; "Prevent self-review" once there is a second reviewer.
- [ ] `AWS_APPLY_ROLE_ARN` on each environment.
- [ ] Leave `AUTO_DEPLOY_ENVIRONMENT` as `dev` or unset. Never `prod`.
- [ ] `TFVARS` is an environment **secret**, never a variable: Actions prints a variable in the deploy log, which is public, and the file holds email addresses and the account ID. The deploy stops if it finds a `TFVARS` variable. Passwords and API keys still do not belong in it: they go in Secrets Manager.

**AWS, each account**

- [ ] Root user: MFA on, no access keys. People sign in through IAM Identity Center with MFA.
- [ ] Apply [bootstrap](bootstrap/README.md) with `security_alert_email` set, then confirm the subscription email.
- [ ] GuardDuty and CloudTrail show as on in the console.
- [ ] The region is enabled in the account (ca-west-1 is opt-in, setup step 2).
- [ ] A budget alarm (not in Terraform yet).
- [ ] In the management account, once, before the first photo is uploaded: opt every account out of AWS's use of content by its AI services. Two parts: enable the policy type "AI services opt-out policies" for the organization, then attach a policy that opts out of all services to the organization's **root**. AWS's way is one button that does it: AWS Organizations, Policies, AI services opt-out policies, "Opt out from all services" ([steps](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_all.html)). Afterwards, check that the policy shows as attached to the root. Without it AWS may keep the photos sent to Rekognition to improve its services ([ADR 0063](../docs/adr/0063-photo-checks-in-another-region.md)).

**Bootstrap again after the permissions boundary change in #71.** An account bootstrapped before that PR must apply [bootstrap](bootstrap/README.md) again before the next deploy or Terraform run, or the roles keep the old boundary and the new permissions are refused.

**First apply and deploy.** The apply policy and the permissions boundary have never met AWS. On `AccessDenied`, add the action in [modules/github-oidc](modules/github-oidc/README.md) and re-apply bootstrap. If GitHub's token cannot assume a role at all, check the `job_workflow_ref` condition first. After the first migrate run, check the master user can still sign in with its password ([ADR 0025](../docs/adr/0025-ci-roles-detection-and-database-roles.md#consequences)).

## Deploying

*As of 2026-09-30 the workflow has never run: no AWS account, GitHub environment or Vercel project exists yet.*

[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) deploys one environment at a time. It does nothing until the settings below exist, so ci never fails because of it.

### When it runs

- **Automatically** after the `ci` workflow succeeds on a push to `main`, to the environment named in the repository variable `AUTO_DEPLOY_ENVIRONMENT` (normally `dev`). Unset: no automatic deploys. It uses `workflow_run` rather than a reusable workflow called from `ci.yml`, so pull request runs never get deploy permissions and a deploy can be re-run on its own. `workflow_run` always runs the copy of `deploy.yml` on `main` and checks out the commit that `ci` tested.
- **By hand** with *Run workflow* (`workflow_dispatch`), choosing `dev`, `staging` or `prod`. It deploys the head of `main`, and refuses if `ci` did not pass for that commit.
- One deploy per environment at a time (`concurrency`, never cancelled mid-run). A newer queued deploy replaces an older queued one.

### What a deploy does

1. Reads the environment's Terraform outputs (ECR URL, cluster, services, `migrate_task`, `api_url`, database identifier).
2. Builds the API image for `linux/arm64` and pushes it to the environment's ECR repository, tagged with the git SHA. ECR tags are immutable, so an image that is already there is reused. The ECR URL comes from the Terraform output rather than a GitHub variable, so there is one source of truth and no repository name in GitHub settings.
3. **Restore point** (staging and prod only): a manual RDS snapshot `deploy-<env>-<sha12>-<run id>-<attempt>`, waited on until available, then the git tag `deploy-<env>-<sha>` (pushed by a separate job, so the job holding AWS credentials has no write access to the repository). Manual snapshots are kept until deleted by hand and cost storage (UNVERIFIED pricing).
4. **Migrations before rollout:** a targeted `terraform apply` updates only the migrate task definition to the new image (`-target=module.outpost.module.migrate.aws_ecs_task_definition.this`), then [`scripts/deploy/run-one-off-task.sh`](../scripts/deploy/run-one-off-task.sh) runs it with `aws ecs run-task`, waits for it to stop, and fails the deploy if the container exit code is not 0. The same script then runs `node dist/seed.js` (reference data only, never `--dev`) as a command override on the same task definition. The seed needs only the database settings, which is all the migrate task definition carries (`DB_HOST`, `DB_PORT`, `DB_NAME` and the injected `DB_USER` / `DB_PASSWORD`). Because the old release is still serving while the migration runs, **migrations must be backwards compatible** (expand first, contract in a later release).
5. **Rollout:** `terraform plan` then `terraform apply` with `-var image_tag=<sha>` in `infra/envs/<env>`, so the task definitions in state match what runs. It then waits for both services with `aws ecs wait services-stable` and checks that each service's primary deployment runs the new tag (the deployment circuit breaker rolls a failed release back, and a rolled-back service also reports stable). The load balancer checks only liveness (`/health`, [ADR 0055](../docs/adr/0055-shallow-liveness-check-for-the-load-balancer.md)); a release that cannot reach the database still counts as failed here, because every API and worker process runs `SELECT 1` at start-up and exits before it listens when that fails, so its tasks never become healthy.
6. **Smoke test:** `curl <api_url>/health/ready` (readiness, which needs the database) with retries. Skipped with a warning while `api_desired_count` is 0.
7. **Web:** the Vercel CLI (`vercel pull`, `vercel build`, `vercel deploy --prebuilt`). `prod` deploys to Vercel's production target with `--prod`; `dev` and `staging` create preview deployments and then run `vercel alias set` to point the environment's web host at that preview, because the preview address is different on every deploy and sign-in and emailed links use `APP_URL`. The host comes from the repository variable `WEB_DOMAIN_DEV` or `WEB_DOMAIN_STAGING`; the job fails before building if it is unset.

The same script runs the staff commands (first admin, trusted host, settling a refund by hand) as one-off tasks from a laptop: [docs/operations/staff-commands.md](../docs/operations/staff-commands.md). The `worker_task` output is `migrate_task` for the worker's task definition, for the one command that needs the worker's whole configuration.

Task logs stay in CloudWatch (the script prints the log group and stream). Set `PRINT_TASK_LOGS=true` in the step to copy them into the Actions log, which is public for this repository.

### GitHub settings

Names only; values come from the bootstrap and environment outputs and are never committed.

| Name | Kind | Where | Value |
|---|---|---|---|
| `AUTO_DEPLOY_ENVIRONMENT` | variable | repository | `dev` to deploy after every green `ci` run on `main`; unset to turn automatic deploys off |
| `AWS_APPLY_ROLE_ARN` | variable | each environment | bootstrap output `github_apply_role_arn` for that environment's account |
| `TF_STATE_BUCKET` | variable | each environment (or repository, while there is one account) | bootstrap output `state_bucket_name` |
| `AWS_REGION` | variable | each environment (or repository) | `ca-west-1` |
| `TFVARS` | secret (multi-line) | each environment | the contents of that environment's `<env>.tfvars` (see `envs/<env>/<env>.example.tfvars`): desired counts, `cors_origins`, Cognito URLs, `app_url`, `email_from` and so on. Required in every environment, dev included: `app_url` has no default anywhere, and staging and prod have no defaults for the web origins either. `image_tag` in it is ignored. A secret because the deploy log is public and Actions prints variables in it. GitHub cannot show a secret again, so the `<env>.tfvars` file on your machine (never committed) is the copy you edit and set again. Keep every setting on one line: the runner hides each line of the secret wherever it appears in a log, and a line that is only `]` or `}` would hide that character everywhere. |
| `VERCEL_ORG_ID` | variable | repository | Vercel team (org) ID |
| `VERCEL_PROJECT_ID` | variable | repository | Vercel project ID of the web app |
| `VERCEL_TOKEN` | secret | repository | Vercel access token scoped to that team |
| `WEB_DOMAIN_DEV`, `WEB_DOMAIN_STAGING` | variable | repository | the host of that environment's `app_url`, no scheme (for example `dev.example.com`). Required for the web job in that environment. Not used for prod |

An environment variable overrides a repository variable with the same name, so `TF_STATE_BUCKET` and `AWS_REGION` can start at repository level (they are already there for the plan job in `terraform.yml`) and move to the environments when staging and prod get their own accounts.

**Environments** (Settings, Environments): create `dev`, `staging` and `prod`.

- Deployment branches: `main` only, on all three. The apply roles also require `deploy.yml` as it is on `main`, so this rule is a second lock.
- Required reviewers on `staging` and `prod` (Fahad). The deploy job waits for approval before it gets AWS credentials. Optionally turn on "Prevent self-review" once there is a second reviewer.
- Optionally a wait timer on `prod`.

**Tags:** if a tag ruleset is added later, allow `github-actions[bot]` to create `deploy-*` tags, or the restore point tag job fails (the snapshot is still taken).

**Scaling** is a change to the `api_desired_count` and `worker_desired_count` lines in that environment's `TFVARS`, followed by a deploy.

### Vercel

- Create the project from `apps/web` (Root Directory `apps/web`, framework Next.js) and **turn off Vercel's own Git deployments**, so only this workflow deploys (UNVERIFIED: via the project's Git settings or `git.deploymentEnabled` in `vercel.json`). That keeps web releases in step with the API they need.
- Environment variables, from [`apps/web/.env.example`](../apps/web/.env.example), set in the Vercel project for **Production** (prod values) and **Preview** (dev or staging values; Vercel has one Preview set unless custom environments are available on the plan, UNVERIFIED):

| Name | Value |
|---|---|
| `API_URL` | the environment's `api_url` output (server side only) |
| `APP_URL` | the web app's public origin |
| `AUTH_MODE` | `cognito` |
| `COGNITO_DOMAIN` | `https://` followed by the `cognito_hosted_domain` output, e.g. `https://outpost-dev.auth.ca-central-1.amazoncognito.com`. The output is a bare host, and the web app checks this value as a full URL and refuses to start without the scheme. The output is null without `cognito_domain_prefix`, and the web app then refuses to start too. |
| `COGNITO_CLIENT_ID` | the `cognito_web_client_id` output |
| `COGNITO_USER_POOL_ID` | the `cognito_user_pool_id` output (the web app refuses `AUTH_MODE=cognito` without it, so every request fails) |
| `VISITOR_ADDRESS_SECRET` | optional, sensitive: the value in the API's `outpost/<env>/app/visitor-address-secret` secret (step 7 and [ADR 0058](../docs/adr/0058-visitor-address-behind-the-web-server.md)); one per Vercel variable set (Production, Preview) |
| `VISITOR_ADDRESS_ENV` | with `VISITOR_ADDRESS_SECRET`: `APP_ENV` of the API in `API_URL` (`dev`, `staging` or `prod`) |
| `UPLOAD_ORIGIN`, `MEDIA_ORIGIN` | only outside ca-west-1: the default content security policy allows `*.s3.ca-west-1.amazonaws.com` only (see `.env.example`) |
| `PRIVATE_MEDIA_ORIGIN` | the environment's media bucket host, `https://<bucket>.s3.ca-west-1.amazonaws.com` (one host, no wildcard): signed links to event photos point there ([ADR 0050](../docs/adr/0050-event-recap-photos.md)). It is allowed on every page. Without it (or a single `UPLOAD_ORIGIN` host) event photos don't load, and the web server logs a line saying so |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | wherever the API has `STRIPE_SECRET_KEY`: the Stripe publishable key of the same account and mode (test or live). Public, and read at build time, so redeploy after changing it. Without it the card form says payments are off |
| `SUPPORT_EMAIL` | optional: the support address the help, legal, suspended and venue answer pages show. Left out while empty |

`APP_URL` must also be in that environment's `cors_origins`, `cognito_callback_urls` (`<APP_URL>/auth/callback`) and `cognito_logout_urls` in `TFVARS`. The mobile app signs in through the same app client, so `cognito_callback_urls` also lists `outpost://auth/callback` and `cognito_logout_urls` lists `outpost://auth/signed-out` (whether Cognito accepts a custom scheme is UNVERIFIED). In dev without a certificate, `api_url` is plain HTTP.

**Domain for dev and staging (hands-on, nothing here has been checked against Vercel: all UNVERIFIED).** A Vercel preview gets a new address on every deploy, so the workflow aliases it to the environment's host.
1. Own a domain and add the dev and staging hosts (for example `dev.example.com`) to the Vercel project, with the DNS records Vercel asks for.
2. Set the repository variable `WEB_DOMAIN_DEV` or `WEB_DOMAIN_STAGING` to that host, and make `app_url`, `cors_origins`, `cognito_callback_urls` and `cognito_logout_urls` in `TFVARS` and the Vercel Preview `APP_URL` use the same host.
3. Deployment Protection: Vercel may put a Vercel sign-in in front of preview deployments by default. Turn it off for the project's previews, or set it so the aliased host is public, or visitors and the Cognito redirect meet a Vercel login instead of the app. Check this in the project's settings.
4. Dev and staging share one Preview variable set unless custom environments are available. Two aliases on one set means both web apps use the same `APP_URL`, `API_URL` and Cognito values, so until custom environments exist only one of them can be deployed correctly.
5. Check the first deploy: the step summary shows the alias, and sign-in on that host comes back to it.

### First deploy of an environment

1. Bootstrap the account and set the GitHub settings above ([First-time setup](#first-time-setup-once-the-aws-account-exists), steps 1 to 5).
2. Apply the environment once by hand with desired counts 0 (for example [envs/dev/README.md](envs/dev/README.md)). The workflow reads its outputs, so it cannot create an environment from nothing.
3. Fill in any secrets in `app_secret_names`.
4. Run the workflow by hand for that environment with desired counts still 0: it pushes the image, runs migrations and the seed, and applies. The smoke test is skipped.
5. Request SES production access now if it is not done yet (setup step 8). Set `api_desired_count = 1` and `worker_desired_count = 1` in `TFVARS` and run it again. The smoke test now runs.
6. Create the Vercel project and its variables, set `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` and `VERCEL_TOKEN` (and `WEB_DOMAIN_DEV` or `WEB_DOMAIN_STAGING` for dev and staging, see the domain steps above), and run it again to deploy the web app.
7. For dev, set `AUTO_DEPLOY_ENVIRONMENT = dev` so every green `main` deploys.

### Rolling back

Revert the commit on `main` and deploy again. The schema is not rolled back by a redeploy: if a migration must be undone, restore the matching `deploy-<env>-*` snapshot to a new instance (RDS restores never overwrite an instance) and point the environment at it, which is a manual Terraform change.

## Before risky migrations

Take a restore point: a manual RDS snapshot of `db_instance_identifier` plus a git tag. The deploy workflow does this for staging and prod (see [Deploying](#deploying)); for dev, or a migration run by hand, do it yourself.

## Monthly cost per environment (rough, UNVERIFIED)

| Item | USD/month |
|---|---|
| Fargate: 1 API + 1 worker task, 0.25 vCPU / 0.5 GB each, ARM64 | 15 to 25 |
| ALB | 16 to 25 |
| RDS db.t4g.micro, 20 GB gp3, single AZ | 15 to 25 |
| Public IPv4 addresses (ALB and tasks) | 10 to 20 |
| Secrets Manager (about 4 secrets), CloudWatch logs and alarms | 5 to 10 |
| SQS, Scheduler, S3, CloudFront, Cognito (Essentials tier under its free threshold) at low volume | 0 to 10 |
| KMS customer managed key for field encryption (about US$1 per key per month plus per-request charges, UNVERIFIED) | about 1 |
| Rekognition image moderation, charged per image checked, one call per upload and two for a PNG with transparency (per-image price UNVERIFIED) | 0 to 5 at early volume |
| WAF (on in staging and prod) | 0 in dev, about 10 when on |
| GuardDuty, state KMS key, VPC flow logs | 3 to 10 |

With `desired_count = 0` the Fargate line drops to zero; the ALB, RDS and IPv4 charges remain.

## Map tiles

`enable_map_tiles = true` adds the `map-tiles` module (private S3 bucket and CloudFront with Origin Access Control and a CORS policy for range requests), the `map_style_url` output and an SSM parameter for `NEXT_PUBLIC_MAP_STYLE_URL`. The bucket starts empty: fill it with `scripts/maps/publish-calgary-tiles.sh <env>` (a Protomaps extract of Calgary, the style, fonts and sprites). The deploy workflow passes the style URL to the web build. Steps, checks and rollback are in [docs/operations/map-tiles.md](../docs/operations/map-tiles.md); the reasoning is in [ADR 0024](../docs/adr/0024-self-hosted-map-tiles.md). The module is tested offline (`terraform test` in `modules/map-tiles`). Cost is a few dollars a month or less at early volume (UNVERIFIED).

## Known gaps and follow-ups

- **App database role (ADR [0022](../docs/adr/0022-app-database-role-with-iam-auth.md), 2026-12-06).** The infrastructure side is built: IAM database authentication on RDS, `rds-db:connect`-scoped task roles for `outpost_app`, and a migrate task that creates the role. The app side is written (2026-12-11): with `DB_AUTH=iam` the API and worker take `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_REGION` and sign a token with `@aws-sdk/rds-signer` for each new connection (`apps/api/src/prisma/database-connection.ts`), and refuse to start if `DATABASE_URL` or `DB_PASSWORD` is also set. In IAM mode each process also runs `SELECT 1` at start-up, so a wrong role or region stops the task (ECS then keeps the previous deployment), and in both modes opening a connection times out after 5 seconds. **It has not run against real RDS (UNVERIFIED).** It stays off (`db_auth = "master"`, the default) until it is checked on dev: apply with `db_auth = "iam"`, confirm the tasks connect as `outpost_app` (for example `select current_user` through a one-off task) and that they keep serving past 15 minutes (UNVERIFIED token lifetime), then set it per environment. While it is off the API and worker run as the master user, whose RDS-managed password rotates (UNVERIFIED default: every 7 days) and is injected only at task start, so a rotation can break new connections until the next deploy.
- **EMAIL_OTP needs SES.** Until `cognito_ses_email` is set, the user pool allows only `PASSWORD` as a first factor (see [modules/cognito](modules/cognito/README.md)).
- **HTTP only in dev** until a certificate exists. Do not send real tokens or personal data over it. Staging and prod require HTTPS.
- **CI role scope** (2026-12-11, [ADR 0025](../docs/adr/0025-ci-roles-detection-and-database-roles.md)). The apply role has scoped policies and every app role has a permissions boundary; untested against AWS. The dev plan role has `ReadOnlyAccess`, which can read dev state.
- **Identity provider secrets in state.** The Google and Apple client secrets are read from Secrets Manager through data sources, so their values end up in Terraform state, which is KMS encrypted, private and has its reads recorded by CloudTrail.
- **App egress** is limited to port 443 (anywhere) and 5432 (to the database). A vendor API on another port needs a new rule.
- **One ECR repository per account.** Promoting the same image to staging and prod means pushing to each, or adding a shared registry later.
- **Not built yet:** the image-resizing Lambda, the SES identity itself (app email and report alerts are wired through `email_from` and `ops_email`, but the sender must be verified by hand), Route 53 records, AWS Config and Security Hub, ALB and CloudFront access logs, a copy of backups in a second region or account, and an outside-in uptime check. The compliance view of these gaps is [docs/compliance/gaps.md](../docs/compliance/gaps.md).

## Audit controls (SOC 2 readiness)

*Added 2026-12-11 ([ADR 0040](../docs/adr/0040-soc2-readiness-programme.md) to [0044](../docs/adr/0044-evidence-collection-and-repository-controls.md)). Control matrix: [docs/compliance/control-matrix.md](../docs/compliance/control-matrix.md).*

- **Log retention and immutability** ([ADR 0042](../docs/adr/0042-log-retention-immutability-and-backups.md)). The CloudTrail bucket has Object Lock (GOVERNANCE, 365 days, `trail_object_lock_mode` in bootstrap). Outside dev, Terraform refuses log retention under 90 days, point-in-time recovery under 14 days, or deletion protection off. Staging and prod keep 35 days of backups. Bootstrap also blocks public S3 access account-wide, turns on EBS encryption by default, and alerts on changes to CloudTrail, GuardDuty, KMS keys, the S3 public access block and root sign-in.
- **Alarms** ([ADR 0043](../docs/adr/0043-alarms-and-on-call-routing.md), `modules/environment/alarms.tf`; the target group checks the liveness probe `/health`, which does not touch the database, per [ADR 0055](../docs/adr/0055-shallow-liveness-check-for-the-load-balancer.md), so a database outage shows as API 5xx rather than no healthy task): load balancer and API 5xx, API p95 latency, no healthy API task, API and worker error logs, database CPU, storage and memory, payment failures a person must act on (reconciliation mismatch or failure, refused payouts, reversals and refunds; runbook in [docs/operations/payments-alarms.md](../docs/operations/payments-alarms.md)), plus the DLQ alarms. Thresholds are in the `alarms` variable.
- **On-call paging:** store the paging tool's HTTPS integration URL as a secret named `outpost/<env>/oncall/<anything>` and set `oncall_endpoint_secret_arn` in that environment's `TFVARS` (and `security_oncall_endpoint_secret_arn` in bootstrap for the security topic). The CI roles may read that path.
- **Restore drill** (`.github/workflows/restore-drill.yml`): set `AWS_RESTORE_DRILL_ROLE_ARN` (bootstrap output `github_restore_drill_role_arn`) on each GitHub environment, and the repository variable `RESTORE_DRILL_ENVIRONMENT` for the quarterly run. The role can only create and delete `outpost-<env>-drill-*` instances.
- **Evidence** (`.github/workflows/evidence.yml`): set the repository variables `AWS_EVIDENCE_ROLE_ARN` (bootstrap output `github_evidence_role_arn`, read-only `SecurityAudit`), `EVIDENCE_AGE_RECIPIENT` (an age public key) and optionally `EVIDENCE_AWS_ENVIRONMENT`, and the secret `EVIDENCE_GITHUB_TOKEN` (fine-grained, read-only: Administration, Dependabot alerts, Environments).

## Checking the code locally

Terraform does not need to be installed; Docker is enough:

```sh
docker run --rm -v "$PWD/infra:/infra" -w /infra hashicorp/terraform:1.16.4 fmt -recursive
docker run --rm -v "$PWD/infra:/infra" -w /infra/envs/dev hashicorp/terraform:1.16.4 init -backend=false
docker run --rm -v "$PWD/infra:/infra" -w /infra/envs/dev hashicorp/terraform:1.16.4 validate
docker run --rm -v "$PWD/infra:/infra" -w /infra/modules/environment --entrypoint sh hashicorp/terraform:1.16.4 -c "terraform init && terraform test"
docker run --rm -v "$PWD/infra:/data" -w /data ghcr.io/terraform-linters/tflint:v0.64.0 --recursive --config /data/.tflint.hcl
```
