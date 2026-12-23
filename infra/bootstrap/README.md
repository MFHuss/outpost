# bootstrap

Run once per AWS account (`outpost-dev`, `outpost-staging`, `outpost-prod`) with your own IAM Identity Center credentials. It creates:

- the **Terraform state bucket** for that account (versioned, encrypted with its own KMS key, public access blocked, TLS-only policy, `prevent_destroy`);
- the **GitHub Actions OIDC provider**, the role `outpost-<env>-github-apply`, in dev also `outpost-<env>-github-plan`, and the **permissions boundary** that every app role carries (see [`modules/github-oidc`](../modules/github-oidc/));
- a **CloudTrail trail** and a **GuardDuty detector** (see [`modules/account-security`](../modules/account-security/)). Set `security_alert_email` to be told about findings.

Apply bootstrap before the environment: environment roles cannot be created without the boundary. Re-apply it whenever `modules/github-oidc` changes, because CI cannot.

## Why local state first

The state bucket is created by this root, so this root cannot keep its state there on its first run. The first apply uses local state; the state is then migrated into the new bucket so it is versioned and shared like every other root.

`versions.tf` always declares the `s3` backend. For the first run it is overridden by a local `backend_override.tf`, which `infra/.gitignore` keeps out of git.

## First run in an account

The commands are for Windows PowerShell 5.1, the shell the first deploy is run from. The same steps with how to tell each worked and what to do when one fails are in [docs/operations/first-deploy.md](../../docs/operations/first-deploy.md), steps 5 and 6.

```powershell
cd infra\bootstrap
aws sso login --profile outpost-dev          # IAM Identity Center
$env:AWS_PROFILE = "outpost-dev"

# 1. Local state for the first apply only.
Set-Content -Path backend_override.tf -Encoding ascii -Value @('terraform {', '  backend "local" {}', '}')

Copy-Item bootstrap.example.tfvars dev.tfvars   # fill in github_owner / github_repo
terraform init
terraform apply "-var-file=dev.tfvars"

# 2. Move the state into the bucket it just created.
terraform output -raw backend_hcl | Set-Content -Encoding ascii backend.hcl
Remove-Item backend_override.tf
terraform init -migrate-state "-backend-config=backend.hcl"
Remove-Item terraform.tfstate, terraform.tfstate.backup   # after checking the migration worked
```

Two things differ from bash, and both fail quietly in PowerShell if written the bash way (checked on Windows PowerShell 5.1, 2026-12-22):

- **Keep the quotes around `"-var-file=dev.tfvars"` and `"-backend-config=backend.hcl"`.** Unquoted, PowerShell splits an argument that has both `=` and `.` into two, and Terraform answers `Too many command line arguments`. The quoted form also works in bash.
- **Do not write `backend.hcl` or `backend_override.tf` with `>`.** In Windows PowerShell `>` writes UTF-16, which Terraform cannot read.

In bash the lines that differ are `export AWS_PROFILE=outpost-dev`, `printf 'terraform {\n  backend "local" {}\n}\n' > backend_override.tf`, `cp`, `terraform output -raw backend_hcl > backend.hcl` and `rm`.

For the next account, start again from step 1 in a fresh clone or after deleting `.terraform/`, with that account's profile and tfvars. Each account keeps its own bootstrap state in its own bucket (`bootstrap/terraform.tfstate`).

Later runs in an account: `terraform init -reconfigure "-backend-config=backend.hcl"`, then `plan` / `apply` as usual.

## After bootstrap

- dev only: put `github_plan_role_arn` in the GitHub repository variable `AWS_PLAN_ROLE_ARN` (this turns on the plan job in `.github/workflows/terraform.yml`).
- Create GitHub environments `dev`, `staging`, `prod`, each restricted to the `main` branch, with required reviewers on staging and prod. Put `github_apply_role_arn` in each environment's `AWS_APPLY_ROLE_ARN` variable.
- Use `backend_hcl` for `envs/<env>/backend.hcl`.

## Notes

- If the account already has a GitHub OIDC provider, set `create_oidc_provider = false` and `existing_oidc_provider_arn`.
- The state bucket name contains the account ID. It is never committed: `backend.hcl` and `*.tfvars` are ignored.
