# envs/dev

The shared development environment (Stripe test mode). It is the only environment expected to be always on at first.

It calls [`modules/environment`](../../modules/environment/) with dev settings (in `main.tf`): no deletion protection, final snapshot skipped, deleted secrets kept for 7 days, debug logging, 14-day logs, ECS Exec on.

## First apply

Prerequisite: [bootstrap](../../bootstrap/README.md) has run in the `outpost-dev` account.

For Windows PowerShell 5.1 (in bash, set the profile with `export AWS_PROFILE=outpost-dev`; the rest is the same). The full step, with what to put in `dev.tfvars`, how to tell it worked and what to do when it fails, is [docs/operations/first-deploy.md](../../../docs/operations/first-deploy.md), step 9.

```powershell
cd infra\envs\dev
$env:AWS_PROFILE = "outpost-dev"
Copy-Item backend.example.hcl backend.hcl     # bucket and region from the bootstrap outputs
Copy-Item dev.example.tfvars dev.tfvars       # set app_url (required); other values have defaults
terraform init "-backend-config=backend.hcl"
terraform plan "-var-file=dev.tfvars"
terraform apply "-var-file=dev.tfvars"
```

Keep the quotes: unquoted, PowerShell splits `-var-file=dev.tfvars` into two arguments and Terraform answers `Too many command line arguments`.

`app_url` has no default: dev is deployed and sends real email, so it must be the dev web app's public https origin (its Vercel deployment), never localhost. Plans fail without it.

This creates all the infrastructure with **`api_desired_count = 0` and `worker_desired_count = 0`**. There is no image in ECR yet, and `image_tag` is the placeholder `not-built-yet`, so no task is started.

## Bringing the services up

1. Fill in each secret in the `app_secret_names` output, if any (none by default). Tasks will not start while a referenced secret is empty.
2. CI builds the backend image (`linux/arm64`) and pushes it to `ecr_repository_url` with the git SHA as its tag.
3. Set `image_tag` to that SHA in `dev.tfvars` and apply, so the migrate task definition uses the new image.
4. Run migrations: copy the `migrate_run_task_command` output and run it.
5. Replace the `email_from` placeholder with a verified SES sender (the worker refuses to start without one, so Terraform refuses `worker_desired_count` above 0 until then). Then set `api_desired_count = 1` and `worker_desired_count = 1`, apply, and check `<api_url>/health`.

Later releases: set `image_tag`, apply, run the migrate task if the release has migrations (before or after the apply, depending on whether the migration is backwards-compatible).

## Notes

- `api_url` is plain HTTP until `certificate_arn` is set. Use it for smoke tests only.
- Email one-time codes need `cognito_ses_email` (see the [infra README](../../README.md)).
- `cognito_domain_prefix` is always needed: web and mobile sign-in both go through the Cognito hosted domain. Google and Apple sign-in also need the provider settings.
- **A deleted app secret keeps its name for 7 days.** Setting `payments`, `stripe_connect_webhook`, `places` or `visitor_address_secret` to `off` (or leaving its line out of `TFVARS`) deletes the secret, and so does `terraform destroy`. The value can be brought back for 7 days with `aws secretsmanager restore-secret --secret-id <name>`. Until then an apply that creates the same name again fails with "already scheduled for deletion". Either restore it and bring it back under Terraform (`terraform import "-var-file=dev.tfvars" 'module.outpost.aws_secretsmanager_secret.app["STRIPE_SECRET_KEY"]' <name>`), or, if the value is not needed, delete it for good with `aws secretsmanager delete-secret --secret-id <name> --force-delete-without-recovery` and apply again. To stop using a secret without deleting it, use `created`, not `off`.
