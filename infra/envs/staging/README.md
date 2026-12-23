# envs/staging

**Not applied yet (as of 2026-09-30).** The environment strategy is an [open question](../../../docs/open-questions.md): at first probably only `dev` is always on, and `staging` is created when it is needed. This root exists so it is ready and so CI validates it alongside dev.

It calls the same [`environment`](../../modules/environment/) module as dev. The differences are in the `locals.settings` block of `main.tf` (CIDR, deletion protection, backup retention, log settings) and in the variables:

- `cors_origins`, `cognito_callback_urls` and `cognito_logout_urls` have no localhost defaults and must be set.
- `app_url` (the public origin of the web app) is required: the plan fails without it, because emails, calendar files and payout links would point at `http://localhost:3000`.
- Set `certificate_arn` before real traffic: without it the API is plain HTTP.

To apply it, follow the steps in the [infra README](../../README.md) for the `outpost-staging` account: run bootstrap there, then

```powershell
Copy-Item backend.example.hcl backend.hcl          # fill in from bootstrap outputs
Copy-Item staging.example.tfvars staging.tfvars    # fill in
terraform init "-backend-config=backend.hcl"
terraform plan "-var-file=staging.tfvars"
```

These are for Windows PowerShell 5.1 and the quotes matter there: unquoted, PowerShell splits `-var-file=staging.tfvars` into two arguments. The quoted form works in bash too.
