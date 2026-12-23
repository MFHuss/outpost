# environment

One complete Outpost environment, composed from the other modules. The roots in [`envs/`](../../envs/) call it with per-environment settings, so dev, staging and prod have the same shape.

## What it creates

| Piece | Module |
|---|---|
| VPC, public and private subnets, S3 gateway endpoint (no NAT) | `network` |
| ECR repository `outpost/backend` | `ecr` |
| ECS cluster | `ecs-cluster` |
| ALB (HTTP only until `certificate_arn` is set) and optional WAF | `alb`, `waf` |
| RDS Postgres 17 | `rds` |
| Cognito user pool and web client | `cognito` |
| SQS queues `identity`, `notifications`, `vendors` (standard) and `payments` (FIFO), each with a DLQ and alarm | `queues` |
| EventBridge Scheduler group and role | `scheduler` |
| Media bucket (`uploads/` for moderation, `public/` for approved photos) and CloudFront serving `public/` only | `s3-media` |
| KMS key `alias/outpost-<env>-fields` for application field encryption (ADR 0008) | this module |
| API and worker services, plus a one-off `migrate` task definition | `ecs-service` |
| App secret containers, SSM config parameters, alerts SNS topic | this module |

## Network rules

| Security group | Inbound | Outbound |
|---|---|---|
| ALB | 80 (and 443 with a certificate) from anywhere | API port, inside the VPC |
| API | API port from the ALB only | 443 anywhere, 5432 to the DB |
| worker (also used by migrate) | none | 443 anywhere, 5432 to the DB |
| DB | 5432 from API and worker | none |

## Container environment

Plain variables (also written to SSM under `/outpost/<env>/config/`):

`APP_ENV`, `AWS_REGION`, `AUTH_MODE=cognito`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`, `CORS_ORIGINS` (comma-separated), `LOG_LEVEL`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `MEDIA_BUCKET`, `MEDIA_MODERATION` (`media_moderation`, `rekognition`), `MEDIA_MODERATION_REGION` (`media_moderation_region`, required, no default: [ADR 0063](../../../docs/adr/0063-photo-checks-in-another-region.md)), `FIELD_ENCRYPTION=kms`, `FIELD_ENCRYPTION_KEY_ID` (the field key ARN), `SCHEDULER_GROUP_NAME`, `SCHEDULER_ROLE_ARN`, `SQS_QUEUE_URL_<NAME>` and `SQS_QUEUE_ARN_<NAME>` for each queue.

Only when set:

- `MEDIA_PUBLIC_BASE_URL`: `https://<cloudfront domain>` with no trailing slash, when `enable_media_cdn` is true (the default). The CloudFront origin path is `/public`, so the app's `<base>/<id>.<ext>` maps to `public/<id>.<ext>`. With CloudFront off the variable is unset, photos cannot be shown, and a `check` block warns at plan time.
- `EMAIL_FROM` (`email_from`), `OPS_EMAIL` (`ops_email`, report alerts; sent through SES from `EMAIL_FROM`, so it needs that too).

Always set: `APP_URL` (`app_url`, required in every environment: an https origin on a public host name, with no path, user name, query or fragment; the API checks the same rules at start-up and refuses to start without it). `email_from` is required once `worker_desired_count` is above 0 (the worker refuses to start without `EMAIL_FROM`), and must not be the example placeholder on `example.invalid`.

`S3_ENDPOINT` is never set in AWS; it exists only for the local SeaweedFS on a developer machine.

Per service: `PORT` (API only, 3001) and `OTEL_SERVICE_NAME` (`outpost-api` or `outpost-worker`). `OTEL_EXPORTER_OTLP_ENDPOINT` is set only when `enable_otel_sidecar` is true; the app should skip exporting when it is unset.

Injected from Secrets Manager at task start:

- `DB_USER`, `DB_PASSWORD` from the RDS-managed secret. The app builds `DATABASE_URL` itself (URL-encoding the password). There is no `DATABASE_URL` secret, because ECS cannot assemble one from the managed secret's JSON.
- Each entry of `app_secrets` for the services listed in its `consumers` (none by default; `SENTRY_DSN` when Sentry is set up).
- The secrets of `feature_secrets`, each turned on in three applies (off, created, then the last step): `VISITOR_ADDRESS_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET` and `GOOGLE_MAPS_API_KEY` for the API, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` for the API and the worker. At `created` the secret exists and no task reads it, so an empty one never stops a task starting. `payments = "stripe"` also sets `PAYMENTS_PROVIDER=stripe`.

Required in staging and prod: `EXPO_ACCESS_TOKEN` for push. The API's config check (`apps/api/src/config/env.ts`) fails at start-up without it when `APP_ENV` is `staging` or `prod`, and both the api and the worker load that config, so both are consumers. It is not declared by default in the module because an empty secret stops tasks from starting; `envs/staging` and `envs/prod` declare it. Declared like this (value put in by hand), then set a value for the secret right after the apply that creates it (or keep tasks at 0 until then). Turn on push security for the Expo project when it is created (setting name UNVERIFIED):

```hcl
app_secrets = {
  EXPO_ACCESS_TOKEN = {
    description = "Expo push access token"
    consumers   = ["api", "worker"]
  }
}
```

The worker reaches Expo's push service over HTTPS, which the existing port 443 egress rule allows.

## IAM

| Role | Permissions |
|---|---|
| API task | `s3:PutObject` (signs presigned upload URLs), `s3:GetObject` (also HEAD, the size check) and `s3:DeleteObject` on `uploads/*` only; `kms:Encrypt` and `kms:Decrypt` on the field key, only when the encryption context `purpose` is `sensitive_interests`; read its secrets and the DB secret |
| Worker task | SQS receive/delete/visibility/send on the main queues; create/update/delete/get schedules in the group; `iam:PassRole` on the scheduler role (to Scheduler only); `s3:GetObject` and `s3:DeleteObject` on `uploads/*` and `s3:PutObject` on `public/*` (moderate, copy approved photos, delete the upload); `rekognition:DetectModerationLabels` (resource `*`); `cognito-idp:AdminDeleteUser` and `AdminGetUser` on the pool; SES send from `email_from` only, when set; read its secrets and the DB secret |
| Migrate task | none (it only needs the DB credentials injected at start) |
| Execution roles | ECR pull, logs, and read of exactly the secrets each task references |
