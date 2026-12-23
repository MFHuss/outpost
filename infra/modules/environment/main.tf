# One complete Outpost environment. The dev, staging and prod roots call this
# module with different settings, so the three stay identical in shape.

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  name = "outpost-${var.environment}"

  image = "${module.ecr.repository_url}:${var.image_tag}"

  # The migration image is the API image plus the Prisma CLI (apps/api/Dockerfile,
  # target "migrate"). The deploy pushes it under the same tag with this suffix.
  migrate_image = "${module.ecr.repository_url}:${var.image_tag}-migrate"

  iam_db_auth = var.db_auth == "iam"

  # Created by bootstrap (modules/github-oidc/boundary.tf). Every role must
  # carry it, or the CI apply role is not allowed to create it.
  permissions_boundary_arn = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:policy/${local.name}-workload-boundary"

  # On outside dev unless set explicitly (ADR 0025).
  enable_waf = var.enable_waf == null ? var.environment != "dev" : var.enable_waf
}

# ---------------------------------------------------------------------------
# Network, registry, cluster
# ---------------------------------------------------------------------------

module "network" {
  source = "../network"

  name       = local.name
  cidr_block = var.vpc_cidr_block

  permissions_boundary_arn = local.permissions_boundary_arn
  flow_log_retention_days  = var.log_retention_days
}

module "ecr" {
  source = "../ecr"

  name         = "outpost/backend"
  force_delete = var.force_destroy
}

module "cluster" {
  source = "../ecs-cluster"

  name               = local.name
  container_insights = var.container_insights
}

# ---------------------------------------------------------------------------
# Security groups for the app tasks. Created here (not in ecs-service) so the
# ALB and the database can reference them without dependency cycles.
# ---------------------------------------------------------------------------

resource "aws_security_group" "api" {
  name        = "${local.name}-api"
  description = "API tasks: inbound from the ALB only"
  vpc_id      = module.network.vpc_id

  tags = { Name = "${local.name}-api" }
}

resource "aws_security_group" "worker" {
  name        = "${local.name}-worker"
  description = "Worker and one-off tasks: no inbound traffic"
  vpc_id      = module.network.vpc_id

  tags = { Name = "${local.name}-worker" }
}

resource "aws_vpc_security_group_ingress_rule" "api_from_alb" {
  security_group_id            = aws_security_group.api.id
  referenced_security_group_id = module.alb.security_group_id
  ip_protocol                  = "tcp"
  from_port                    = var.api_port
  to_port                      = var.api_port
  description                  = "API port from the ALB"
}

# Egress: HTTPS to the internet (AWS APIs, ECR, Stripe, Expo, vendors) and
# Postgres to the database. DNS through the VPC resolver is not filtered by
# security groups.
locals {
  app_security_groups = {
    api    = aws_security_group.api.id
    worker = aws_security_group.worker.id
  }
}

resource "aws_vpc_security_group_egress_rule" "app_https" {
  for_each = local.app_security_groups

  security_group_id = each.value
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  description       = "HTTPS to AWS APIs and external providers"
}

resource "aws_vpc_security_group_egress_rule" "app_postgres" {
  for_each = local.app_security_groups

  security_group_id            = each.value
  referenced_security_group_id = module.rds.security_group_id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "Postgres"
}

# ---------------------------------------------------------------------------
# Load balancer and optional WAF
# ---------------------------------------------------------------------------

module "alb" {
  source = "../alb"

  name              = local.name
  vpc_id            = module.network.vpc_id
  vpc_cidr_block    = module.network.vpc_cidr_block
  public_subnet_ids = module.network.public_subnet_ids
  target_port       = var.api_port
  # Liveness only (ADR 0055): a database outage must not make ECS replace
  # every task. Readiness (/health/ready) is for the deploy smoke test.
  health_check_path   = "/health"
  certificate_arn     = var.certificate_arn
  domain_name         = var.api_domain_name
  deletion_protection = var.deletion_protection
}

# WAF availability in ca-west-1 is UNVERIFIED; if it is missing, set
# enable_waf = false or move the region.
module "waf" {
  source = "../waf"
  count  = local.enable_waf ? 1 : 0

  name               = "${local.name}-api"
  resource_arn       = module.alb.arn
  log_retention_days = var.log_retention_days

  rate_limit_per_5_minutes = var.waf_rate_limit_per_5_minutes
}

# ---------------------------------------------------------------------------
# Data, identity, async, media
# ---------------------------------------------------------------------------

module "rds" {
  source = "../rds"

  name       = local.name
  vpc_id     = module.network.vpc_id
  subnet_ids = module.network.private_subnet_ids

  allowed_security_group_ids = local.app_security_groups

  instance_class               = var.db_instance_class
  multi_az                     = var.db_multi_az
  backup_retention_days        = var.db_backup_retention_days
  deletion_protection          = var.deletion_protection
  skip_final_snapshot          = var.db_skip_final_snapshot
  log_retention_days           = var.log_retention_days
  performance_insights_enabled = var.db_performance_insights_enabled
}

module "cognito" {
  source = "../cognito"

  name                = local.name
  deletion_protection = var.deletion_protection
  domain_prefix       = var.cognito_domain_prefix
  callback_urls       = var.cognito_callback_urls
  logout_urls         = var.cognito_logout_urls
  ses_email           = var.cognito_ses_email
  google              = var.google_identity_provider
  apple               = var.apple_identity_provider
}

resource "aws_sns_topic" "alerts" {
  # Not encrypted with the AWS-managed SNS key on purpose: CloudWatch alarms
  # cannot publish to topics that use it. Alerts carry no sensitive data.
  name = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "alerts_email" {
  count = nonsensitive(var.alert_email != null) ? 1 : 0 # only whether it is set, never the address

  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

module "queues" {
  source = "../queues"

  name_prefix     = local.name
  standard_queues = var.standard_queues
  fifo_queues     = var.fifo_queues
  alarm_actions   = [aws_sns_topic.alerts.arn]
}

module "scheduler" {
  source = "../scheduler"

  name              = local.name
  target_queue_arns = values(module.queues.queue_arns)

  permissions_boundary_arn = local.permissions_boundary_arn
}

module "media" {
  source = "../s3-media"

  name                 = local.name
  cors_allowed_origins = var.cors_origins
  enable_cloudfront    = var.enable_media_cdn
  force_destroy        = var.force_destroy
}

# Copies of people's data (ADR 0051). Off until the owner has chosen how long a
# copy is kept (OQ-5): data_export_retention_hours is null by default, so there
# is no bucket and the app answers 503 for every export route.
module "exports" {
  source = "../s3-exports"
  count  = var.data_export_retention_hours != null ? 1 : 0

  name            = local.name
  retention_hours = var.data_export_retention_hours
  force_destroy   = var.force_destroy
}

# Self-hosted map tiles (PMTiles on S3 + CloudFront). Off by default: the bucket
# is empty until scripts/maps/publish-calgary-tiles.sh uploads a style and an
# extract, and a style URL that returns 404 would break the Explore map instead
# of leaving the quadrant fallback in place.
module "map_tiles" {
  source = "../map-tiles"
  count  = var.enable_map_tiles ? 1 : 0

  name                 = local.name
  cors_allowed_origins = var.map_tiles_cors_origins
  force_destroy        = var.force_destroy
}

# For tools outside ECS: the deploy workflow reads the map_style_url output
# and builds the web app with it as NEXT_PUBLIC_MAP_STYLE_URL.
resource "aws_ssm_parameter" "map_style_url" {
  count = var.enable_map_tiles ? 1 : 0

  name  = "/outpost/${var.environment}/config/NEXT_PUBLIC_MAP_STYLE_URL"
  type  = "String"
  value = module.map_tiles[0].style_url
}

# Without CloudFront nothing serves approved photos, and the app falls back to
# its local MEDIA_PUBLIC_BASE_URL default, which is wrong outside a laptop.
check "media_is_served" {
  assert {
    condition     = var.enable_media_cdn
    error_message = "enable_media_cdn is false: MEDIA_PUBLIC_BASE_URL is not set, so photo URLs will not work."
  }
}

# Customer managed key for application-layer encryption of sensitive columns:
# private identity interests (ADR 0008, purpose=sensitive_interests) and
# private places (ADR 0023, purpose=event_private_place). The app encrypts and
# decrypts small values with it directly. The key policy in kms.tf decides who.
resource "aws_kms_key" "fields" {
  description             = "${local.name} application field encryption (ADR 0008)"
  enable_key_rotation     = true
  deletion_window_in_days = var.field_key_deletion_window_days
}

resource "aws_kms_alias" "fields" {
  name          = "alias/${local.name}-fields"
  target_key_id = aws_kms_key.fields.key_id
}

# ---------------------------------------------------------------------------
# App secrets and config
#
# Terraform creates the secret containers only. Values are set out of band
# (console or `aws secretsmanager put-secret-value`) so they never enter code
# or state. A task will not start while a secret it references has no value.
# ---------------------------------------------------------------------------

locals {
  # Secrets turned on in steps (var.feature_secrets). `switch` is the step the
  # environment is at and `on` the step at which the tasks read the secret.
  # The one place the off / created / on rule lives; the env roots only pass
  # the steps through.
  feature_secret_definitions = {
    VISITOR_ADDRESS_SECRET = {
      switch      = var.feature_secrets.visitor_address
      on          = "on"
      consumers   = ["api"]
      description = "Signs visitor addresses from the web server to the API (same value in Vercel)"
    }
    STRIPE_SECRET_KEY = {
      switch      = var.feature_secrets.payments
      on          = "stripe"
      consumers   = ["api", "worker"]
      description = "Stripe secret API key (sk_live_... in prod only, sk_test_... elsewhere)"
    }
    STRIPE_WEBHOOK_SECRET = {
      switch      = var.feature_secrets.payments
      on          = "stripe"
      consumers   = ["api", "worker"]
      description = "Signing secret of the Stripe webhook endpoint (whsec_...)"
    }
    # Read only while payments is stripe. With payments back at created (the
    # emergency stop) an "on" here counts as created: the secret and its value
    # stay, and no task reads it until payments is stripe again.
    STRIPE_CONNECT_WEBHOOK_SECRET = {
      switch = (
        var.feature_secrets.stripe_connect_webhook == "on" && var.feature_secrets.payments != "stripe"
        ? "created" : var.feature_secrets.stripe_connect_webhook
      )
      on          = "on"
      consumers   = ["api"]
      description = "Signing secret of the Stripe webhook endpoint for connected accounts (whsec_...)"
    }
    GOOGLE_MAPS_API_KEY = {
      switch      = var.feature_secrets.places
      on          = "google"
      consumers   = ["api"]
      description = "Google Maps Platform API key for Places search (server side only)"
    }
  }

  # off: no secret. created: the secret exists and no task reads it, so an
  # empty one never stops a task starting. The last step: the tasks read it.
  feature_secrets = {
    for k, d in local.feature_secret_definitions : k => {
      description = d.description
      consumers   = d.switch == d.on ? d.consumers : []
    } if d.switch != "off"
  }

  app_secrets = merge(var.app_secrets, local.feature_secrets)

  # "none" unless both Stripe secrets are in place (ADR 0030). Without this
  # the app's own default (none) applied everywhere, and no deployed
  # environment could take a payment.
  payments_provider = var.feature_secrets.payments == "stripe" ? "stripe" : "none"
}

resource "aws_secretsmanager_secret" "app" {
  for_each = local.app_secrets

  name                    = "outpost/${var.environment}/app/${lower(replace(each.key, "_", "-"))}"
  description             = each.value.description
  recovery_window_in_days = var.secret_recovery_window_days
}

locals {
  secrets_for = {
    for svc in ["api", "worker"] : svc => {
      for k, v in local.app_secrets : k => aws_secretsmanager_secret.app[k].arn if contains(v.consumers, svc)
    }
  }

  db_secret_arn = module.rds.master_user_secret_arn

  # DB_USER and DB_PASSWORD come from the RDS-managed secret (JSON keys). The
  # migrate task always uses the master user. The API and worker do too until
  # db_auth is "iam" (ADR 0022), after which they get no database secret.
  db_secrets = {
    DB_USER     = "${local.db_secret_arn}:username::"
    DB_PASSWORD = "${local.db_secret_arn}:password::"
  }
  app_db_secrets     = local.iam_db_auth ? {} : local.db_secrets
  app_db_secret_arns = local.iam_db_auth ? [] : [local.db_secret_arn]

  # Every secret a service's task role may read. Empty for a service with no
  # app secret once db_auth is "iam"; its ReadSecrets statement is then left
  # out, because IAM refuses a statement with no Resource.
  readable_secret_arns = {
    for svc in ["api", "worker"] : svc => concat(local.app_db_secret_arns, values(local.secrets_for[svc]))
  }

  # What the app needs to mint an IAM auth token for its own database role.
  app_db_env = local.iam_db_auth ? {
    DB_AUTH   = "iam"
    DB_USER   = var.db_app_username
    DB_REGION = data.aws_region.current.region
  } : {}

  # Keys come from the input lists so they are known at plan time (needed for
  # for_each on the SSM parameters).
  # rds-db:connect is scoped to one database user on this instance. The ARN
  # uses the instance's DbiResourceId, not its name (UNVERIFIED format:
  # arn:aws:rds-db:<region>:<account>:dbuser:<DbiResourceId>/<user>).
  app_db_connect_arn = "arn:${data.aws_partition.current.partition}:rds-db:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:dbuser:${module.rds.resource_id}/${var.db_app_username}"

  queue_names   = concat(var.standard_queues, var.fifo_queues)
  queue_url_env = { for k in local.queue_names : "SQS_QUEUE_URL_${upper(k)}" => module.queues.queue_urls[k] }
  queue_arn_env = { for k in local.queue_names : "SQS_QUEUE_ARN_${upper(k)}" => module.queues.queue_arns[k] }

  # Non-secret config shared by the API and the worker. Also written to SSM
  # Parameter Store for tools outside ECS (CI, scripts, the web build).
  shared_config = merge(
    {
      APP_ENV                 = var.environment
      AWS_REGION              = data.aws_region.current.region
      AUTH_MODE               = "cognito"
      COGNITO_USER_POOL_ID    = module.cognito.user_pool_id
      COGNITO_CLIENT_ID       = module.cognito.web_client_id
      CORS_ORIGINS            = join(",", var.cors_origins)
      LOG_LEVEL               = var.log_level
      DB_HOST                 = module.rds.address
      DB_PORT                 = tostring(module.rds.port)
      DB_NAME                 = module.rds.database_name
      MEDIA_BUCKET            = module.media.bucket_name
      MEDIA_MODERATION        = var.media_moderation
      FIELD_ENCRYPTION        = "kms"
      FIELD_ENCRYPTION_KEY_ID = aws_kms_key.fields.arn
      SCHEDULER_GROUP_NAME    = module.scheduler.group_name
      SCHEDULER_ROLE_ARN      = module.scheduler.role_arn
      # Venue requests (ADR 0049) stay off until a later deploy turns them on.
      VENUE_REQUESTS    = "off"
      PAYMENTS_PROVIDER = local.payments_provider
    },
    # Only the settings that were given: the rest keep the app's defaults.
    {
      for k, v in {
        PAYMENTS_SERVICE_FEE_BPS         = var.payment_settings.service_fee_bps
        PAYOUT_EARLY_SHARE_BPS           = var.payment_settings.payout_early_share_bps
        PAYOUT_EARLY_CAP_CENTS           = var.payment_settings.payout_early_cap_cents
        PAYOUT_EARLY_MIN_EVENTS          = var.payment_settings.payout_early_min_events
        PAYOUT_FUNDS_DELAY_BUSINESS_DAYS = var.payment_settings.payout_funds_delay_business_days
        PAYOUT_DISPUTE_BUFFER_DAYS       = var.payment_settings.payout_dispute_buffer_days
      } : k => tostring(v) if v != null
    },
    # S3_ENDPOINT is deliberately never set in AWS (local SeaweedFS only).
    var.enable_media_cdn ? {
      MEDIA_PUBLIC_BASE_URL     = module.media.public_base_url
      MEDIA_CDN_DISTRIBUTION_ID = module.media.cdn_distribution_id
    } : {},
    # The app treats a missing retention as "feature off". Paused keeps the bucket
    # (and so the app's ability to delete files) but takes the retention away.
    var.data_export_retention_hours != null ? { EXPORTS_BUCKET = module.exports[0].bucket_name } : {},
    var.data_export_retention_hours != null && !var.data_export_paused ? {
      DATA_EXPORT_RETENTION_HOURS = tostring(var.data_export_retention_hours)
    } : {},
    { APP_URL = var.app_url },
    nonsensitive(var.email_from != null) ? { EMAIL_FROM = var.email_from } : {},
    nonsensitive(var.ops_email != null) ? { OPS_EMAIL = var.ops_email } : {},
    local.queue_url_env,
    local.queue_arn_env,
  )
}

resource "aws_ssm_parameter" "config" {
  for_each = local.shared_config

  name  = "/outpost/${var.environment}/config/${each.key}"
  type  = "String"
  value = each.value
}

# ---------------------------------------------------------------------------
# Task role permissions
# ---------------------------------------------------------------------------

# API: presigned media uploads, field encryption and runtime secret reads.
data "aws_iam_policy_document" "api" {
  # Presigned PUT URLs carry the API's permissions, so it needs PutObject on
  # uploads/ itself. GetObject also covers HeadObject (the size check after an
  # upload); DeleteObject discards an upload that fails the check.
  statement {
    sid       = "MediaUploads"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = [module.media.uploads_objects_arn]
  }

  # Without s3:ListBucket, S3 answers HEAD and GET for a key that does not
  # exist with 403, not 404, so "upload missing" would surface as an error.
  # No s3:prefix condition: HEAD and GET requests do not carry that key.
  # https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html
  statement {
    sid       = "MediaBucketList"
    actions   = ["s3:ListBucket"]
    resources = [module.media.bucket_arn]
  }

  # Event recap photos (ADR 0050): the API only presigns short GET links for
  # people allowed to see a photo. No write, no delete: the worker does those.
  statement {
    sid       = "RecapPhotoLinks"
    actions   = ["s3:GetObject"]
    resources = [module.media.recaps_objects_arn]
  }

  # Data export downloads: the API only presigns a short GET link, so it can
  # read copies and nothing else (no write, no delete, no listing). The worker
  # builds and deletes them. Both exist only while the feature is on.
  dynamic "statement" {
    for_each = var.data_export_retention_hours != null ? [1] : []
    content {
      sid       = "DataExportDownloads"
      actions   = ["s3:GetObject"]
      resources = [module.exports[0].objects_arn]
    }
  }

  # Private identity interests and private places. The encryption context
  # condition keeps this grant from being used for anything else.
  statement {
    sid       = "FieldEncryption"
    actions   = ["kms:Encrypt", "kms:Decrypt"]
    resources = [aws_kms_key.fields.arn]

    condition {
      test     = "StringEquals"
      variable = "kms:EncryptionContext:purpose"
      values   = local.api_key_purposes
    }
  }

  # Only when there is a secret to read. With db_auth = "iam" and no app
  # secret for this service the list is empty, and IAM refuses a statement
  # that has no Resource, which would stop the apply part-way.
  dynamic "statement" {
    for_each = length(local.readable_secret_arns.api) > 0 ? [1] : []
    content {
      sid       = "ReadSecrets"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = local.readable_secret_arns.api
    }
  }

  dynamic "statement" {
    for_each = local.iam_db_auth ? [1] : []
    content {
      sid       = "ConnectToDatabase"
      actions   = ["rds-db:connect"]
      resources = [local.app_db_connect_arn]
    }
  }
}

# Worker: consume and publish queue messages (it runs the outbox relay),
# manage one-off schedules, moderate and publish photos, delete Cognito users
# after a failed age check (ADR 0011), send email and read its secrets.
data "aws_iam_policy_document" "worker" {
  statement {
    sid = "Queues"
    actions = [
      "sqs:ReceiveMessage",
      "sqs:DeleteMessage",
      "sqs:ChangeMessageVisibility",
      "sqs:GetQueueAttributes",
      "sqs:GetQueueUrl",
      "sqs:SendMessage",
    ]
    resources = values(module.queues.queue_arns)
  }

  statement {
    sid = "Schedules"
    actions = [
      "scheduler:CreateSchedule",
      "scheduler:UpdateSchedule",
      "scheduler:DeleteSchedule",
      "scheduler:GetSchedule",
    ]
    resources = [module.scheduler.schedule_arn_pattern]
  }

  statement {
    sid       = "PassSchedulerRole"
    actions   = ["iam:PassRole"]
    resources = [module.scheduler.role_arn]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["scheduler.amazonaws.com"]
    }
  }

  # Photo moderation: read the upload (Rekognition reads it this way too),
  # copy approved ones to public/ (CopyObject
  # needs GetObject on the source and PutObject on the destination), and
  # delete the upload afterwards or when it is rejected or abandoned.
  statement {
    sid       = "MediaUploads"
    actions   = ["s3:GetObject", "s3:GetObjectVersion", "s3:DeleteObject"]
    resources = [module.media.uploads_objects_arn]
  }

  # ListBucket makes a missing upload a 404 (NoSuchKey) instead of a 403.
  statement {
    sid       = "MediaBucketList"
    actions   = ["s3:ListBucket"]
    resources = [module.media.bucket_arn]
  }

  # DeleteObject: photos leave the public prefix on account deletion and
  # moderation removal.
  statement {
    sid       = "MediaPublish"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = [module.media.public_objects_arn]
  }

  # Event recap photos (ADR 0050): write an approved photo, and delete it on a
  # purge, a rejection or housekeeping. No read: only the API hands links out.
  statement {
    sid       = "RecapPhotoFiles"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = [module.media.recaps_objects_arn]
  }

  # Data export files: write a copy, and delete it when it expires, is deleted
  # or the account goes. No read: only the API hands copies out.
  dynamic "statement" {
    for_each = var.data_export_retention_hours != null ? [1] : []
    content {
      sid       = "DataExportFiles"
      actions   = ["s3:PutObject", "s3:DeleteObject"]
      resources = [module.exports[0].objects_arn]
    }
  }

  dynamic "statement" {
    for_each = var.enable_media_cdn ? [1] : []
    content {
      sid       = "PurgeCdn"
      actions   = ["cloudfront:CreateInvalidation"]
      resources = [module.media.cdn_distribution_arn]
    }
  }

  # Reminder emails include a private place's address (ADR 0023). Decrypt only,
  # and never private interests.
  statement {
    sid       = "ReadPrivatePlaces"
    actions   = ["kms:Decrypt"]
    resources = [aws_kms_key.fields.arn]

    condition {
      test     = "StringEquals"
      variable = "kms:EncryptionContext:purpose"
      values   = local.worker_key_purposes
    }
  }

  # DetectModerationLabels takes no resource ARN (UNVERIFIED). Rekognition
  # reads the S3 object with the caller's permissions (UNVERIFIED), which the
  # MediaUploads statement grants. Rekognition availability in ca-west-1 is
  # UNVERIFIED (docs/open-questions.md).
  dynamic "statement" {
    for_each = var.media_moderation == "rekognition" ? [1] : []
    content {
      sid       = "ModerateImages"
      actions   = ["rekognition:DetectModerationLabels"]
      resources = ["*"]
    }
  }

  statement {
    sid       = "DeleteCognitoUsers"
    actions   = ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminGetUser"]
    resources = [module.cognito.user_pool_arn]
  }

  # Transactional email ("You're in", reminders) and report alerts to
  # OPS_EMAIL, all from one verified sender.
  dynamic "statement" {
    for_each = nonsensitive(var.email_from != null) ? [var.email_from] : []
    content {
      sid       = "SendEmail"
      actions   = ["ses:SendEmail", "ses:SendRawEmail"]
      resources = ["*"]
      condition {
        test     = "StringEquals"
        variable = "ses:FromAddress"
        values   = [statement.value]
      }
    }
  }

  # Only when there is a secret to read (see the API's policy above).
  dynamic "statement" {
    for_each = length(local.readable_secret_arns.worker) > 0 ? [1] : []
    content {
      sid       = "ReadSecrets"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = local.readable_secret_arns.worker
    }
  }

  dynamic "statement" {
    for_each = local.iam_db_auth ? [1] : []
    content {
      sid       = "ConnectToDatabase"
      actions   = ["rds-db:connect"]
      resources = [local.app_db_connect_arn]
    }
  }
}

# ---------------------------------------------------------------------------
# Services
# ---------------------------------------------------------------------------

module "api" {
  source = "../ecs-service"

  name              = "${local.name}-api"
  cluster_arn       = module.cluster.cluster_arn
  image             = local.image
  command           = var.api_command
  working_directory = var.container_working_directory
  container_port    = var.api_port
  cpu               = var.api_cpu
  memory            = var.api_memory
  cpu_architecture  = var.cpu_architecture
  desired_count     = var.api_desired_count

  environment = merge(local.shared_config, local.app_db_env, {
    PORT              = tostring(var.api_port)
    OTEL_SERVICE_NAME = "outpost-api"
  })
  secrets     = merge(local.secrets_for.api, local.app_db_secrets)
  secret_arns = concat(local.app_db_secret_arns, values(local.secrets_for.api))

  task_role_policies       = { api = data.aws_iam_policy_document.api.json }
  permissions_boundary_arn = local.permissions_boundary_arn

  subnet_ids         = module.network.public_subnet_ids
  security_group_ids = [aws_security_group.api.id]
  assign_public_ip   = true

  load_balancer = { target_group_arn = module.alb.target_group_arn }

  enable_otel_sidecar    = var.enable_otel_sidecar
  enable_execute_command = var.enable_execute_command
  log_retention_days     = var.log_retention_days
}

module "worker" {
  source = "../ecs-service"

  name              = "${local.name}-worker"
  cluster_arn       = module.cluster.cluster_arn
  image             = local.image
  command           = var.worker_command
  working_directory = var.container_working_directory
  cpu               = var.worker_cpu
  memory            = var.worker_memory
  cpu_architecture  = var.cpu_architecture
  desired_count     = var.worker_desired_count

  environment = merge(local.shared_config, local.app_db_env, {
    OTEL_SERVICE_NAME = "outpost-worker"
  })
  secrets     = merge(local.secrets_for.worker, local.app_db_secrets)
  secret_arns = concat(local.app_db_secret_arns, values(local.secrets_for.worker))

  task_role_policies       = { worker = data.aws_iam_policy_document.worker.json }
  permissions_boundary_arn = local.permissions_boundary_arn

  subnet_ids         = module.network.public_subnet_ids
  security_group_ids = [aws_security_group.worker.id]
  assign_public_ip   = true

  # Give in-flight jobs time to finish or release their messages.
  stop_timeout_seconds = 60

  enable_otel_sidecar    = var.enable_otel_sidecar
  enable_execute_command = var.enable_execute_command
  log_retention_days     = var.log_retention_days
}

# One-off task definition for database migrations and the reference seed (no
# service). Run it with the command in the migrate_run_task_command output
# before deploying a release that needs the new schema. It runs the -migrate
# image as the elevated master user (the only task that does), then creates
# or updates the app's own least-privilege database role. Uses the worker
# security group, which can reach the database and has no inbound rules.
module "migrate" {
  source = "../ecs-service"

  name              = "${local.name}-migrate"
  create_service    = false
  cluster_arn       = module.cluster.cluster_arn
  image             = local.migrate_image
  command           = var.migrate_command
  working_directory = var.container_working_directory
  cpu               = 256
  memory            = 512
  cpu_architecture  = var.cpu_architecture

  environment = {
    APP_ENV   = var.environment
    LOG_LEVEL = var.log_level
    DB_HOST   = module.rds.address
    DB_PORT   = tostring(module.rds.port)
    DB_NAME   = module.rds.database_name

    # Substituted into ensure-app-role.sql by migrate_command.
    APP_DB_USER = var.db_app_username
  }
  secrets     = local.db_secrets
  secret_arns = [local.db_secret_arn]

  permissions_boundary_arn = local.permissions_boundary_arn

  subnet_ids         = module.network.public_subnet_ids
  security_group_ids = [aws_security_group.worker.id]
  assign_public_ip   = true

  log_retention_days = var.log_retention_days
}
