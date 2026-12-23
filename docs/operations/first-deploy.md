# First deploy of dev

*Written 2026-12-22. Nothing here has been run against AWS: no account exists yet. Every command was checked against the code and, where a page is linked, against the vendor's documentation on that date. Anything not checked is marked UNVERIFIED. When a step behaves differently from this page, fix the page in the same pull request as the fix.*

This is the ordered list from an empty AWS account to a person signing up on `dev`. It is written for one person on Windows with PowerShell who has not set this stack up before. It does not repeat [infra/README.md](../../infra/README.md); it puts that file's steps in order, adds the exact commands, and says how to tell each step worked.

It assumes the infrastructure fixes from the readiness review are merged (pull request #137: `payments`, `places`, `payment_settings`, managed login, the `worker_task` output). Related pages: [rollback.md](rollback.md), [staff-commands.md](staff-commands.md), [service-levels.md](service-levels.md).

## How to read a step

Each step has the same five parts.

- **Who:** the owner (you, at a keyboard) or the pipeline (GitHub Actions, after you start it).
- **Do:** the commands, for Windows PowerShell 5.1, run from the repository folder unless a `cd` says otherwise.
- **Worked when:** what you should see.
- **If it fails:** the likely causes, most likely first.
- **Undo:** how to take the step back.

## Three PowerShell rules that will save an hour

1. **Put quotes around any argument that has both `=` and `.` in it.** PowerShell splits `-var-file=dev.tfvars` into `-var-file=dev` and `.tfvars` before Terraform sees it (checked on Windows PowerShell 5.1, 2026-12-22). Write `"-var-file=dev.tfvars"` and `"-backend-config=backend.hcl"`. Terraform's error for the unquoted form is `Too many command line arguments`.
2. **Never write a file Terraform reads with `>`.** In Windows PowerShell `>` writes UTF-16, which Terraform cannot parse. Use `Set-Content -Encoding ascii`, as the steps below do.
3. **`$env:AWS_PROFILE` lasts for one window.** A new PowerShell window needs `$env:AWS_PROFILE = "outpost-dev"` again, and `aws sso login` again after the session expires (the error is `Token has expired` or `The SSO session associated with this profile has expired`).

The READMEs under `infra/bootstrap` and `infra/envs` show the same PowerShell commands. Other command lines under `infra/` and `scripts/` may be written for bash; where one differs from this page, use this page.

## What works after each stage

| Stage | Steps | What works at the end |
|---|---|---|
| A | 1 to 14 | The API and the web app run on dev. A person can sign up with an email address and a password and reach the app. You are an admin. |
| B | 15 to 17 | The worker runs, so email, reminders and deletions work. Sign-in by email code replaces the password. |
| C | 18 to 23 | The API has its own https address. Venue search, test-mode payments and photos work. |

Known limits at the end of stage A, so they are not mistaken for faults:

- **No email from the app and no background work.** The worker stays at 0 until SES has a verified sender (step 15).
- **Sign-in asks for a password,** not an email code, until step 16. The verification code at sign-up comes from Cognito's own sender, `no-reply@verificationemail.com`, which stops at 50 emails a day for the whole account (step 14).
- **The API is plain http** until step 18. The web server on Vercel talks to it across the internet, so use only test accounts until then.
- **A host finds no venue** until step 20. The web form's "my own address" option still works.
- **Paid events are off** until step 21.
- **Use only your own test photos** until step 22: each upload is sent to a US Region for the check, and AWS may keep it until you opt out.

---

## Stage A: the API, the web app and a first account

### 1. AWS Organization, the dev account and your own sign-in

- **Who:** owner, in the AWS console.
- **Do:** follow step 1 of [First-time setup](../../infra/README.md#first-time-setup-once-the-aws-account-exists). In short: create the management account, create an Organization, create the member account `outpost-dev`, turn on IAM Identity Center, create a user for yourself with a passkey or hardware key, create the permission set `AdministratorAccess`, and assign your user to `outpost-dev` with it. Put MFA on the root user of both accounts and create no access keys ([SOC-ORG-03](../compliance/gaps.md#owner-tickets)).
  - Pick Identity Center's home Region once; it cannot be moved. Use `ca-central-1`. Whether Identity Center can live in `ca-west-1` is UNVERIFIED.
  - Staging and prod accounts are not needed for this page.
- **Worked when:** the Identity Center access portal (its address is on the Identity Center dashboard) lists `outpost-dev` with `AdministratorAccess` after you sign in with MFA.
- **If it fails:** account creation can take some minutes and a new AWS account can be held for card or phone verification. Wait for the email from AWS.
- **Undo:** close the member account from the Organization's accounts page. AWS keeps a closed account for 90 days (UNVERIFIED).

### 2. Turn on the Calgary Region

`ca-west-1` is an opt-in Region. It is off in a new account and every call to it fails until it is on ([Enable or disable AWS Regions](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html), read 2026-12-22).

- **Who:** owner. Do it in the console now (signed in to `outpost-dev`: account menu, Account, AWS Regions, Canada West (Calgary), Enable), or with the two commands below after step 4.
- **Do:**

  ```powershell
  aws account enable-region --region-name ca-west-1
  aws account get-region-opt-status --region-name ca-west-1
  ```

- **Worked when:** the second command prints `"RegionOptStatus": "ENABLED"`. `ENABLING` means wait; AWS says a few minutes, sometimes hours.
- **If it fails:** `AccessDenied` means you are signed in to the wrong account or without the administrator permission set.
- **Undo:** `aws account disable-region --region-name ca-west-1`, only after everything in it is destroyed.

### 3. Tools on your PC

- **Who:** owner.
- **Do:**

  ```powershell
  winget install --id Amazon.AWSCLI -e
  winget install --id Hashicorp.Terraform -e --version 1.16.4
  winget install --id GitHub.cli -e
  winget install --id jqlang.jq -e
  ```

  Close and reopen PowerShell, then:

  ```powershell
  aws --version
  terraform version
  gh auth status
  ```

  Terraform is pinned to the version the pipeline uses (`TF_VERSION` in `.github/workflows/deploy.yml`). You and the pipeline share one state file, and an older Terraform may refuse a state written by a newer one (UNVERIFIED), so do not let it drift ahead. `jq` and Git Bash (part of Git for Windows) are needed only for [staff-commands.md](staff-commands.md).
- **Worked when:** `aws --version` starts with `aws-cli/2`, `terraform version` says `Terraform v1.16.4`, and `gh auth status` shows you logged in (run `gh auth login` if not).
- **If it fails:** `winget` not found means App Installer is missing; install it from the Microsoft Store.
- **Undo:** `winget uninstall` with the same ids.

### 4. An AWS CLI profile for the dev account

- **Who:** owner.
- **Do:**

  ```powershell
  aws configure sso
  ```

  Answer: session name `outpost`; the start URL and Region from the Identity Center dashboard (the Region is Identity Center's, from step 1); default registration scopes; then pick `outpost-dev` and `AdministratorAccess`; default client Region `ca-west-1`; output `json`; profile name `outpost-dev`. Then:

  ```powershell
  $env:AWS_PROFILE = "outpost-dev"
  aws sts get-caller-identity
  ```

- **Worked when:** the last command prints the 12-digit id of `outpost-dev` (not the management account) and an ARN containing `AWSReservedSSO_AdministratorAccess`.
- **If it fails:** `The security token included in the request is invalid` or `UnrecognizedClientException` with the Region set to `ca-west-1` means step 2 has not finished. `Token has expired`: run `aws sso login --profile outpost-dev`.
- **Undo:** remove the `[profile outpost-dev]` block from `%UserProfile%\.aws\config`.

### 5. Bootstrap the account

This creates the Terraform state bucket, the GitHub sign-in (OIDC) provider, the two pipeline roles, the permissions boundary, CloudTrail and GuardDuty. What each is for: [infra/bootstrap/README.md](../../infra/bootstrap/README.md).

- **Who:** owner.
- **Do:**

  ```powershell
  cd infra\bootstrap
  Set-Content -Path backend_override.tf -Encoding ascii -Value @('terraform {', '  backend "local" {}', '}')
  Copy-Item bootstrap.example.tfvars dev.tfvars
  notepad dev.tfvars
  ```

  In `dev.tfvars` set `github_owner` and `github_repo` to the two halves of the repository address **in exactly the capitals GitHub shows** (the role's trust condition compares them letter for letter), and `security_alert_email` to an inbox you read. Then:

  ```powershell
  terraform init
  terraform plan "-var-file=dev.tfvars"
  terraform apply "-var-file=dev.tfvars"
  ```

  Read the plan before typing `yes`. It should only add resources.
- **Worked when:** the apply ends with `Apply complete!` and prints outputs including `state_bucket_name`, `github_apply_role_arn` and `github_plan_role_arn`. An email from AWS Notifications asks you to confirm the alert subscription: confirm it.
- **If it fails:**
  - `Too many command line arguments`: rule 1 above.
  - An `OpenIDConnectProvider` that already exists: set `create_oidc_provider = false` and `existing_oidc_provider_arn` in `dev.tfvars` (the bootstrap README's notes).
  - An error on the CloudTrail bucket or the trail. Delivery into a bucket with Object Lock has not been tried (UNVERIFIED). To get past it, set `enable_account_security = false`, apply, and open a ticket: the account then has no audit trail, which must not last.
  - Anything else: an apply that fails half way is safe to run again. Terraform continues from what exists.
- **Undo:** `terraform destroy "-var-file=dev.tfvars"` removes the roles and detection. It refuses to delete the state bucket, its KMS key and the trail bucket on purpose (`prevent_destroy`), and the trail bucket's objects are locked for 365 days. A truly clean slate means closing the account.

### 6. Move the bootstrap state into the bucket

- **Who:** owner, same window and folder.
- **Do:**

  ```powershell
  terraform output -raw backend_hcl | Set-Content -Encoding ascii backend.hcl
  Remove-Item backend_override.tf
  terraform init -migrate-state "-backend-config=backend.hcl"
  terraform state list
  ```

  Answer `yes` when Terraform asks to copy the state. Only after `terraform state list` prints the resources:

  ```powershell
  Remove-Item terraform.tfstate, terraform.tfstate.backup
  ```

- **Worked when:** `terraform state list` prints a few dozen lines, and `aws s3 ls s3://<state_bucket_name>/bootstrap/` shows `terraform.tfstate`.
- **If it fails:** an error reading `backend.hcl` at line 1 means the file was written with `>` (rule 2). Write it again with the command above. If the copy fails, the local `terraform.tfstate` is still the truth: put `backend_override.tf` back and nothing is lost.
- **Undo:** not needed. Later bootstrap runs start with `terraform init -reconfigure "-backend-config=backend.hcl"`.

### 7. GitHub: variables and the dev environment

Names and reasons are in [GitHub settings](../../infra/README.md#github-settings). Values are never committed.

- **Who:** owner.
- **Do,** still in `infra\bootstrap`:

  ```powershell
  gh variable set AWS_REGION --body "ca-west-1"
  gh variable set TF_STATE_BUCKET --body (terraform output -raw state_bucket_name)
  ```

  In the repository's Settings, Environments: create `dev`, and under Deployment branches choose "Selected branches" and add `main`. Create `staging` and `prod` the same way when their accounts exist, with required reviewers. Then:

  ```powershell
  gh variable set AWS_APPLY_ROLE_ARN --env dev --body (terraform output -raw github_apply_role_arn)
  ```

  Leave `AWS_PLAN_ROLE_ARN` and `AUTO_DEPLOY_ENVIRONMENT` unset for now (step 23).
- **Worked when:** `gh variable list` shows the two repository variables and `gh variable list --env dev` shows the role.
- **If it fails:** `gh` asks which repository when run outside the clone; add `--repo <owner>/<repo>`.
- **Undo:** `gh variable delete <name>` (add `--env dev` for the environment one).

### 8. Choose the web address and create the Vercel project

The API and Cognito need the web app's public address before they are created, so the address comes first.

- **Who:** owner, in Vercel. All of it is UNVERIFIED against Vercel; the list and the cautions are in [Vercel](../../infra/README.md#vercel).
- **Do:**
  1. Create the project from `apps/web` (Root Directory `apps/web`, framework Next.js) and turn off Vercel's own Git deployments.
  2. Choose the dev host. With a domain you own: add `dev.<your domain>` to the project and create the DNS record Vercel shows. Without one: pick an unused name such as `outpost-dev-<something>.vercel.app` (whether `vercel alias set` accepts a `vercel.app` name with a token is UNVERIFIED; if it refuses, a domain is needed).
  3. Turn off Deployment Protection for previews, or the Cognito redirect meets a Vercel login.
  4. Create an access token for the team, then:

  ```powershell
  gh variable set WEB_DOMAIN_DEV --body "<the host, no https://>"
  gh variable set VERCEL_ORG_ID --body "<team id>"
  gh variable set VERCEL_PROJECT_ID --body "<project id>"
  gh secret set VERCEL_TOKEN
  ```

  `gh secret set` asks for the value, so the token never sits in your command history.
- **Worked when:** the host is listed under the project's Domains without a warning.
- **If it fails:** continue anyway. Steps 9 to 12 need only the host name; the web app itself deploys in step 13.
- **Undo:** delete the project and the four GitHub settings.

### 9. Create the dev environment (nothing running yet)

- **Who:** owner.
- **Do:** first check that Calgary offers the database this creates. It costs nothing and saves a failed apply:

  ```powershell
  aws rds describe-orderable-db-instance-options --engine postgres --db-instance-class db.t4g.micro --region ca-west-1 --query "OrderableDBInstanceOptions[].EngineVersion" --output text
  ```

  It must print version numbers that include a `17.` one. If it prints nothing, the class is not offered there: choose one that is (run the command without `--db-instance-class` and with `--query "OrderableDBInstanceOptions[?starts_with(EngineVersion,'17')].DBInstanceClass"`), and change the default of `db_instance_class` in `infra/modules/environment/variables.tf` in a pull request before going on.

  ```powershell
  cd ..\envs\dev
  Copy-Item ..\..\bootstrap\backend.hcl backend.hcl
  Copy-Item dev.example.tfvars dev.tfvars
  notepad dev.tfvars
  ```

  In `dev.tfvars`:
  - replace `dev.example.com` with the host from step 8 in `app_url`, `cors_origins`, `cognito_callback_urls` and `cognito_logout_urls` (keep the `localhost` and `outpost://` entries);
  - set `cognito_domain_prefix` to something unique in the Region, for example `outpost-dev-` and four random letters;
  - set `alert_email`;
  - leave `api_desired_count = 0`, `worker_desired_count = 0`, `db_auth = "master"`, `payments = "off"`, `stripe_connect_webhook = "off"`, `places = "off"` and the `email_from` placeholder as they are;
  - keep every setting on one line, lists included. Step 10 explains why.

  ```powershell
  terraform init "-backend-config=backend.hcl"
  terraform plan "-var-file=dev.tfvars"
  terraform apply "-var-file=dev.tfvars"
  ```

  The apply takes 10 to 20 minutes, most of it the database.
- **Worked when:** `Apply complete!`, and:

  ```powershell
  terraform output api_url
  terraform output cognito_hosted_domain
  aws ecs describe-services --cluster (terraform output -raw cluster_name) --services (terraform output -raw api_service_name) --query "services[0].[status,desiredCount]"
  ```

  print an `http://` address, a host ending in `.amazoncognito.com`, and `ACTIVE` with `0`. Confirm the second alert email (alarms).
- **If it fails:**
  - `Domain already associated with another user pool` or a prefix error: choose another `cognito_domain_prefix`.
  - The managed login branding resource is refused: managed login in `ca-west-1` is UNVERIFIED. See the fallback in [modules/cognito](../../infra/modules/cognito/README.md#sign-in-pages-managed-login).
  - An instance class, engine version or Fargate ARM64 is refused in `ca-west-1` (all UNVERIFIED): the error names the resource. The database class is the default of `db_instance_class` in `infra/modules/environment/variables.tf`. ARM64 has no one-line switch: `cpu_architecture` is not exposed by the environment roots and the workflow builds `linux/arm64` only, so that case needs a code change.
  - `The target group does not have an associated load balancer`: fixed in #137; run the apply again.
  - A quota error (addresses, VPCs): new accounts have low limits. Request the increase the message names.
- **Undo:** `terraform destroy "-var-file=dev.tfvars"`. Dev has no deletion protection and skips the final snapshot, so this deletes the dev database for good. The field encryption key stays for 7 days before AWS deletes it.

### 10. Give the pipeline the same settings

The pipeline plans with the GitHub secret `TFVARS`, not your file. If they differ, the next deploy undoes your apply.

It is a secret, not a variable, because this repository is public and so are its deploy logs. Actions prints a variable in the log of every deploy, and the file holds `alert_email`, `ops_email`, `email_from` and the account id. A secret is shown as `***`. The deploy refuses to run if it finds a `TFVARS` variable.

- **Who:** owner, same folder.
- **Do:**

  ```powershell
  Get-Content -Raw dev.tfvars | gh secret set TFVARS --env dev
  ```

  From now on change `dev.tfvars`, run that line again, then deploy.
- **Worked when:** `gh secret list --env dev` shows `TFVARS` with the time you set it. GitHub cannot show a secret's value, so `dev.tfvars` on your PC is the only copy: back it up somewhere private. The real check is step 11, where the plan step should list no change you did not expect.
- **Three things to know:**
  - **One setting per line.** The runner hides each line of the secret wherever that exact line appears in a log (read in the runner's source on 2026-12-22). A line that is only `]` or `}` would turn every such character in the log into `***`. Write lists as `cors_origins = ["https://a", "https://b"]`.
  - **Hiding a line does not hide a value on its own,** so the workflow does three more things. It finds every email address in the file and tells the runner to hide each one by itself, before any step that could print one. The plan is not printed, only the action and address of each changed resource. And Terraform treats the email settings (`alert_email`, `ops_email`, `email_from`, `cognito_ses_email`) as sensitive. The final apply does print its progress lines and any error from AWS, which is where an address could otherwise have appeared. The account id is not hidden: it is in every ARN the log prints.
  - **Passwords and API keys still do not go in this file.** They go in Secrets Manager (steps 20 and 21).
- **Undo:** `gh secret delete TFVARS --env dev`.

**Any later apply from your PC needs the image tag.** After step 11 the services run a real image. The default `image_tag` is the placeholder `not-built-yet`, so a plain `terraform apply "-var-file=dev.tfvars"` would point the running services at an image that does not exist. The circuit breaker should keep the old tasks running, but the release stays broken until the next deploy repairs it. Whenever this page or [rollback.md](rollback.md) says to apply by hand, pass the tag that is running:

```powershell
$td = aws ecs describe-services --cluster (terraform output -raw cluster_name) --services (terraform output -raw api_service_name) --query "services[0].taskDefinition" --output text
$image = aws ecs describe-task-definition --task-definition $td --query "taskDefinition.containerDefinitions[0].image" --output text
$sha = $image.Split(":")[-1]
terraform plan "-var-file=dev.tfvars" "-var=image_tag=$sha"
terraform apply "-var-file=dev.tfvars" "-var=image_tag=$sha"
```

`$sha` must be 40 letters and digits; stop if it is `not-built-yet` or empty.

### 11. First pipeline run: image, migrations, seed

- **Who:** pipeline, started by the owner. `main` must have a green `ci` run for its newest commit.
- **Do:**

  ```powershell
  gh workflow run deploy -f environment=dev
  gh run watch
  ```

  It builds and pushes both images, runs the migrations and the reference seed as one-off tasks, and applies with the new image tag. What each step does: [What a deploy does](../../infra/README.md#what-a-deploy-does).
- **Worked when:** the run is green, the smoke test step shows the warning that `api_desired_count` is 0, and the web job deploys or is skipped.
- **If it fails:** this is the first time the pipeline's role meets AWS, so expect one or two rounds.
  - `Not authorized to perform sts:AssumeRoleWithWebIdentity`: the trust condition did not match. Check, in order: `github_owner` and `github_repo` capitals (step 5); the run used environment `dev`; `deploy.yml` on `main` is the file that ran. The `job_workflow_ref` claim on an ordinary job is UNVERIFIED; if everything else matches, that condition in `infra/modules/github-oidc` is the suspect.
  - `AccessDenied` on some action during plan or apply: add the action in `infra/modules/github-oidc`, merge, then apply bootstrap again by hand (step 5's commands, after `terraform init -reconfigure "-backend-config=backend.hcl"`). The pipeline cannot change its own role.
  - The migrate task fails: the step prints the CloudWatch log group and stream. Read it with `aws logs tail /ecs/outpost-dev-migrate --since 30m`.
  - `ECS did not start the task` with a capacity or platform message: Fargate ARM64 in `ca-west-1` (step 9).
- **Undo:** nothing to undo while counts are 0. Pushed images stay in ECR until its lifecycle rule removes old ones.

### 12. Start the API

- **Who:** owner, then pipeline.
- **Do:** in `dev.tfvars` set `api_desired_count = 1`. Leave the worker at 0. Then:

  ```powershell
  Get-Content -Raw dev.tfvars | gh secret set TFVARS --env dev
  gh workflow run deploy -f environment=dev
  gh run watch
  ```

- **Worked when:** the run is green including the smoke test, and:

  ```powershell
  curl.exe -s ((terraform output -raw api_url) + "/health/ready")
  ```

  answers (add `-i` to see the `200` status line). This check needs the database, so it also proves the API can reach it.
- **If it fails:** the deploy waits, then reports that the service did not become stable.

  ```powershell
  aws ecs describe-services --cluster (terraform output -raw cluster_name) --services (terraform output -raw api_service_name) --query "services[0].events[0:5].message"
  aws logs tail /ecs/outpost-dev-api --since 15m
  ```

  A message about a secret means a secret a task reads is empty (none are read by default). A start-up error in the log names the setting the API refused. `CannotPullContainerError` with an architecture message is the ARM64 case.
- **Undo:** set the count back to 0 and deploy.

### 13. The web app

- **Who:** owner (variables), then pipeline.
- **Do:** in the Vercel project, set the **Preview** variables from the table in [Vercel](../../infra/README.md#vercel). The values that come from Terraform:

  ```powershell
  terraform output -raw api_url
  terraform output -raw cognito_hosted_domain
  terraform output -raw cognito_web_client_id
  terraform output -raw cognito_user_pool_id
  terraform output -raw media_bucket_name
  ```

  `COGNITO_DOMAIN` is `https://` followed by the hosted domain. `APP_URL` is `https://` followed by the host from step 8. `AUTH_MODE` is `cognito`. `PRIVATE_MEDIA_ORIGIN` is `https://<media bucket>.s3.ca-west-1.amazonaws.com`. Then:

  ```powershell
  gh workflow run deploy -f environment=dev
  gh run watch
  ```

- **Worked when:** the run's summary shows `Web (dev) alias: https://<host>` and that address shows the Outpost landing page.
- **If it fails:** a build error naming a variable means it is missing or lacks `https://`. A Vercel login page means Deployment Protection (step 8). The `vercel alias set` step failing means the host is not on the project.
- **Undo:** remove the alias or the deployment in Vercel.

### 14. Sign up, then make yourself an admin

- **Who:** owner, in a browser.
- **Do:** open `https://<host>`, choose to sign in, and on Cognito's page choose to sign up with your email address and a password of 14 characters or more. Enter the code Cognito emails you. Finish the onboarding in the app, including the date of birth and a username.
- **Worked when:** you land in the app signed in, and the account is in the pool:

  ```powershell
  aws cognito-idp list-users --user-pool-id (terraform output -raw cognito_user_pool_id) --query "Users[].UserStatus"
  ```

  prints `CONFIRMED`.
- **If it fails:**
  - `redirect_mismatch` on Cognito's page: `cognito_callback_urls` does not contain `https://<host>/auth/callback` exactly. Fix `dev.tfvars`, step 10's line, deploy.
  - Cognito shows an error page with no form: the client has no branding style, or managed login is not offered in the Region ([modules/cognito](../../infra/modules/cognito/README.md#sign-in-pages-managed-login)).
  - No code arrives: until step 16, Cognito sends from its own address and stops at 50 emails a day for the whole account, a limit that cannot be raised and resets at 09:00 UTC ([Cognito quotas](https://docs.aws.amazon.com/cognito/latest/developerguide/quotas.html), read 2026-12-22). That is enough for you alone and not for testers. Check spam, wait, or go to step 16.
  - The app returns to the landing page signed out: read the API log (step 12) for a refused token.
- **Then:** grant yourself the admin role with [staff-commands.md](staff-commands.md), and open `https://<host>/admin`.
- **Undo:** delete the account in the app's settings (needs the worker to finish, step 15), or `aws cognito-idp admin-delete-user`.

**Write down what you saw at sign-up.** Three things can only be learned here and decide later work: whether the sign-up page insists on a password once email codes are on (step 16), whether `prompt=login` shows the sign-in form again when the staff console asks for a fresh sign-in (suspending an account more than 10 minutes after signing in, [ADR 0054](../adr/0054-staff-session-limits-and-recent-sign-in.md)), and whether the mobile callback `outpost://auth/callback` was accepted by the apply.

---

## Stage B: email

Read [modules/cognito, "Email, and which SES Region"](../../infra/modules/cognito/README.md#email-and-which-ses-region) first. A pool in Calgary sends through SES in `ca-central-1`; the worker sends through SES in `ca-west-1`. So the same sender is verified twice, and each Region has its own sandbox.

### 15. A verified sender in Calgary, then the worker

- **Who:** owner (SES console, Region `ca-west-1`), then pipeline.
- **Do:** create an identity. A domain you own is best (add the three DKIM records SES shows to your DNS); a single email address works for testing. When it shows Verified, set `email_from` in `dev.tfvars` to an address on it, set `ops_email`, set `worker_desired_count = 1`, then step 10's line and a deploy.
- **Worked when:** the deploy is green and `aws logs tail /ecs/outpost-dev-worker --since 10m` shows the worker started. Trigger an email to yourself from the app and receive it.
- **If it fails:** Terraform refuses a worker count above 0 while `email_from` is the placeholder. In the sandbox SES sends only to addresses you verified, so verify your own inbox too. Mail to anyone else is rejected, retried and ends in the notifications dead-letter queue, which raises an alarm ([dlq-redrive runbook](../compliance/runbooks/dlq-redrive.md)).
- **Undo:** worker count back to 0 and deploy.

### 16. Email codes at sign-in

- **Who:** owner (SES console, Region `ca-central-1`), then pipeline.
- **Do:**
  1. Verify the same sender in `ca-central-1`.
  2. On that identity, Authorization, add the sending authorization policy from [the AWS page](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html) that lets `cognito-idp.ca-west-1.amazonaws.com` send, with `aws:SourceAccount` set to the dev account id and `aws:SourceArn` to the pool's ARN.
  3. Uncomment `cognito_ses_email` in `dev.tfvars` with the `ca-central-1` identity ARN, then step 10's line and a deploy.
- **Worked when:** `terraform output cognito_email_otp_enabled` is `true`, and signing in with a new address offers a code by email, which arrives from your sender.
- **If it fails:** an apply error about the email identity or `SourceArn` means the policy in 2 is missing or names the wrong pool. A plan warning from `check "ses_identity_region"` means the ARN is in the wrong Region. Cognito creates a service-linked role the first time; the pipeline role is allowed to (`email.cognito-idp.amazonaws.com` in `infra/modules/github-oidc/apply-policy.tf`), and if AWS still refuses, apply once by hand from `infra\envs\dev` with the image tag that is running ([step 10](#10-give-the-pipeline-the-same-settings), "Any later apply from your PC needs the image tag").
- **Undo:** comment `cognito_ses_email` out again and deploy. Sign-in returns to passwords.

### 17. Leave the SES sandbox

- **Who:** owner. Do it now; approval is not instant.
- **Do:** in the SES console, Account dashboard, request production access, once in `ca-west-1` and once in `ca-central-1`.
- **Worked when:** each dashboard shows production access, and a code reaches an address you never verified.
- **Undo:** none needed.

---

## Stage C: https, venues, payments, photos

### 18. A domain and a certificate for the API

Needed before real people use dev, before Stripe (its webhooks need https) and before the mobile app. Terraform does not create DNS records or certificates.

- **Who:** owner.
- **Do:**
  1. In ACM, Region `ca-west-1`, request a public certificate for `api-dev.<your domain>` with DNS validation, and add the CNAME it shows at your DNS provider. Wait for Issued.
  2. Add a CNAME `api-dev.<your domain>` pointing at the load balancer's name, which is `api_url` without `http://`.
  3. Set `certificate_arn` and `api_domain_name` in `dev.tfvars`, then step 10's line and a deploy.
  4. Change `API_URL` in Vercel to `https://api-dev.<your domain>` and deploy again (a Vercel variable applies only to a new deployment).
- **Worked when:** `curl.exe -s https://api-dev.<your domain>/health/ready` returns 200 and the `http://` address redirects to https.
- **Undo:** remove the two settings and deploy; the load balancer goes back to http.

### 19. The app's own database role

The RDS master password rotates on its own (every 7 days, UNVERIFIED) and a running task keeps the old one, so an API that has been up for a while starts failing new connections. The fix is the app's own role with IAM sign-in ([ADR 0022](../adr/0022-app-database-role-with-iam-auth.md)), which the first migrate run created.

- **Who:** owner, then pipeline.
- **Do:** set `db_auth = "iam"` in `dev.tfvars`, then step 10's line and a deploy.
- **Worked when:** the deploy is green, `/health/ready` is 200, and it is still 200 twenty minutes later (IAM tokens last 15 minutes, so this shows new connections get new tokens).
- **If it fails:** the task exits at start-up and the circuit breaker keeps the old release. Go back to `"master"` and deploy. Until this step is done, a deploy (which restarts the tasks) is the cure for sudden database sign-in failures on dev.
- **After this:** the [staff commands](staff-commands.md), run on the worker's task, sign in with the app's own role as well, so they no longer use the master user.
- **Undo:** `db_auth = "master"` and deploy.

### 20. Venue search

- **Who:** owner (Google Cloud console), then pipeline.
- **Do:** create a Google Maps Platform key restricted to the Places API (menu names UNVERIFIED). Set `places = "created"`, step 10's line, deploy. Then put the key in.

  **A secret typed on a command line stays in the PowerShell history file.** The way that leaves no trace is the Secrets Manager console: open `outpost/dev/app/google-maps-api-key`, Retrieve secret value, Set secret value, paste as plaintext. If you use the command instead, clear the history straight after:

  ```powershell
  aws secretsmanager put-secret-value --secret-id outpost/dev/app/google-maps-api-key --secret-string "<key>"
  Remove-Item (Get-PSReadLineOption).HistorySavePath
  ```

  Set `places = "google"`, step 10's line, deploy.
- **Worked when:** searching for a venue on the create-event form returns Calgary places.
- **If it fails:** the API not starting after `google` means the secret is empty: `created` first, value second, `google` third. To stop using the key go back to `created`, never `off`.
- **Undo:** `places = "created"` and deploy.

### 21. Stripe test mode

- **Who:** owner (Stripe dashboard, test mode), then pipeline. Needs step 18.
- **Do:** follow the Stripe line under step 9 of [First-time setup](../../infra/README.md#first-time-setup-once-the-aws-account-exists): `payments = "created"` and a deploy; register the webhook endpoint `https://api-dev.<your domain>/v1/payments/webhook` for the events listed in [payments.md](../architecture/payments.md); put the two values in:

  ```powershell
  aws secretsmanager put-secret-value --secret-id outpost/dev/app/stripe-secret-key --secret-string "<sk_test_...>"
  aws secretsmanager put-secret-value --secret-id outpost/dev/app/stripe-webhook-secret --secret-string "<whsec_...>"
  ```

  then `payments = "stripe"` and a deploy; then `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` in Vercel and one more deploy. The warning in step 20 applies: paste the values in the Secrets Manager console, or clear the history after the commands.
- **Worked when:** a host can put a price on an event, a guest can pay with a Stripe test card, and the webhook's page in Stripe shows 200 responses.
- **Optional, after that: payout accounts.** Stripe sends events about hosts' payout accounts only to a second endpoint, with its own signing secret ([payments.md](../architecture/payments.md)). Without it everything works, but a host who finishes payout set-up must press "Check again". To add it: `stripe_connect_webhook = "created"` and a deploy; register a second endpoint at the same address with "Events from" set to connected accounts; put its `whsec_` value in `outpost/dev/app/stripe-connect-webhook-secret`; then `stripe_connect_webhook = "on"` and a deploy. It needs `payments = "stripe"`.
- **Disputes** raise the `dispute` alarm; the steps are in the [payments runbook](payments-alarms.md#dispute).
- **Undo:** `payments = "created"` and a deploy. Paid events switch off and no secret is deleted. `stripe_connect_webhook` can stay `on`: its secret is read only while `payments` is `stripe`. Do this freely while only test payments exist. Once anyone has a payment in flight it has side effects: read [Stopping payments or the worker](rollback.md#stopping-payments-or-the-worker) first.

### 22. Photos

- **Who:** owner.
- **What happens already:** no Canadian Region offers Rekognition's `DetectModerationLabels` ([endpoints](https://docs.aws.amazon.com/general/latest/gr/rekognition.html), read 2026-12-22), so the worker sends each uploaded image to `us-west-2` for the check. The owner agreed to a US Region on 2026-12-22 ([ADR 0063](../adr/0063-photo-checks-in-another-region.md)). `media_moderation_region` is set in each environment root, so there is nothing to switch on.
- **Do, before the first real photo:** turn on an AI services opt-out policy for the organization. Without one, AWS may keep and use content sent to its AI services, Rekognition included, to improve them. In the **management** account: AWS Organizations, Policies, AI services opt-out policies, Enable, then "Opt out from all services" ([AWS page](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_all.html), read 2026-12-22). That attaches this policy to the root, so it covers every account:

  ```json
  { "services": { "default": { "opt_out_policy": { "@@assign": "optOut" } } } }
  ```

  Worked when `aws organizations describe-effective-policy --policy-type AISERVICES_OPT_OUT_POLICY`, run in the dev account, shows `optOut` for `default`. Your own test photos before this are no harm; anyone else's are.
- **Worked when:** an uploaded profile photo appears within a minute (UNVERIFIED: the call to another Region has not run against AWS yet).
- **If uploads stay "checking":** the worker is retrying a failed call and the media dead-letter alarm will fire. Read the worker's log for the Rekognition error.

### 23. Automatic deploys and pull request plans

- **Who:** owner, once the steps above are stable.
- **Do:**

  ```powershell
  gh variable set AUTO_DEPLOY_ENVIRONMENT --body "dev"
  ```

  Every green `ci` on `main` then deploys to dev. Optionally set `AWS_PLAN_ROLE_ARN` to the bootstrap output `github_plan_role_arn` to get a plan on infrastructure pull requests. That plan uses default variables, not `TFVARS`, so it lists differences from the real dev that are not real changes (noise, not a fault).
- **Undo:** `gh variable delete AUTO_DEPLOY_ENVIRONMENT`.

Also do now: a monthly budget alarm in the Billing console (not in Terraform), and the hand-made settings in [Settings to make by hand](../../infra/README.md#settings-to-make-by-hand).

---

## What dev costs while it is up

The table is in [infra/README.md](../../infra/README.md#monthly-cost-per-environment-rough-unverified). With both counts at 0 the load balancer, the database and the public addresses still cost money. To stop paying, destroy the environment (step 9, Undo); bootstrap can stay.

Sign-in is not free for ever. The hosted sign-in pages (managed login) and email codes need Cognito's **Essentials** plan, which the pool uses. It costs nothing for the first 10,000 people who sign in during a month, then US$0.015 for each one above that ([Cognito pricing](https://aws.amazon.com/cognito/pricing/), read 2026-12-22). The cheaper Lite plan has neither feature, so it is not a way to save money here.

## Taking dev down and bringing it back

`terraform destroy "-var-file=dev.tfvars"` in `infra\envs\dev` removes everything in the environment. Before creating it again, know that:

- the database and its contents are gone (no final snapshot in dev);
- the Cognito pool is gone, so every account is gone, and the domain prefix may not be free again at once (UNVERIFIED): choose a new one if the apply says it is taken;
- data encrypted with the old field key cannot be read by a new key, which only matters if a database snapshot is restored into the new environment;
- the Vercel variables that came from Terraform outputs (step 13) all change;
- the app secrets (Stripe, Places) are deleted, and each name stays taken for 7 days. Creating the environment again inside that time fails on them with "already scheduled for deletion". Either set those switches to `off` for the first apply and wait, or delete each one for good first: `aws secretsmanager delete-secret --secret-id <name> --force-delete-without-recovery` ([envs/dev](../../infra/envs/dev/README.md)).

Then repeat steps 9 to 14.
