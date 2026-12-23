# Offline tests with a mocked AWS provider: no account or credentials needed.
# They catch planning errors that `terraform validate` cannot (for example
# for_each over values only known after apply) and check key wiring.
#
#   cd infra/modules/environment && terraform init && terraform test

mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["ca-west-1a", "ca-west-1b", "ca-west-1c"]
    }
  }

  mock_data "aws_region" {
    defaults = {
      region = "ca-west-1"
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  # Mocks generate random strings; give ARN attributes a valid shape where the
  # provider validates them.
  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:ca-west-1:123456789012:outpost-test-alerts"
    }
  }

  mock_resource "aws_kms_key" {
    defaults = {
      arn = "arn:aws:kms:ca-west-1:123456789012:key/00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/outpost-test"
    }
  }

  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:ca-west-1:123456789012:log-group:outpost-test"
    }
  }

  mock_resource "aws_wafv2_web_acl" {
    defaults = {
      arn = "arn:aws:wafv2:ca-west-1:123456789012:regional/webacl/outpost-test/00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      arn = "arn:aws:cloudfront::123456789012:distribution/E123456789"
    }
  }

  mock_resource "aws_lb" {
    defaults = {
      arn      = "arn:aws:elasticloadbalancing:ca-west-1:123456789012:loadbalancer/app/outpost-test/0123456789abcdef"
      dns_name = "outpost-test-123.ca-west-1.elb.amazonaws.com"
    }
  }

  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:ca-west-1:123456789012:targetgroup/outpost-test-api/0123456789abcdef"
    }
  }

  mock_resource "aws_ecs_cluster" {
    defaults = {
      arn = "arn:aws:ecs:ca-west-1:123456789012:cluster/outpost-test"
    }
  }

  mock_resource "aws_ecs_task_definition" {
    defaults = {
      arn = "arn:aws:ecs:ca-west-1:123456789012:task-definition/outpost-test:1"
    }
  }

  mock_resource "aws_db_instance" {
    defaults = {
      address = "outpost-test.example.ca-west-1.rds.amazonaws.com"
      port    = 5432
      db_name = "outpost"

      resource_id = "db-TESTRESOURCEID"
      master_user_secret = [{
        secret_arn    = "arn:aws:secretsmanager:ca-west-1:123456789012:secret:rds!db-test"
        secret_status = "active"
        kms_key_id    = "alias/aws/secretsmanager"
      }]
    }
  }
}

variables {
  environment           = "dev"
  image_tag             = "test"
  app_url               = "https://dev.example.com"
  cors_origins          = ["http://localhost:3000"]
  cognito_callback_urls = ["http://localhost:3000/auth/callback"]

  media_moderation_region = "us-west-2"
}

# ADR 0063: no Canadian region checks photos.
run "refuses_a_region_that_cannot_check_photos" {
  command = plan

  variables {
    media_moderation_region = "ca-central-1"
  }

  expect_failures = [var.media_moderation_region]
}

# Plan with unknown values: fails if any count or for_each depends on
# something only known after apply.
run "plans_with_defaults" {
  command = plan

  assert {
    condition     = length(module.queues.queue_urls) == 5
    error_message = "Expected five queues (identity, notifications, platform, vendors, payments)."
  }

  # ADR 0049: venue requests stay off in every deployed environment until a
  # later, deliberate change turns them on. Every env root uses this module.
  assert {
    condition     = local.shared_config["VENUE_REQUESTS"] == "off"
    error_message = "VENUE_REQUESTS must be \"off\" in deployed environments (ADR 0049)."
  }
}

run "plans_with_all_options" {
  command = plan

  variables {
    certificate_arn       = "arn:aws:acm:ca-west-1:123456789012:certificate/test"
    enable_waf            = true
    enable_otel_sidecar   = true
    cognito_domain_prefix = "outpost-test"
    alert_email           = "alerts@example.com"
    email_from            = "hello@example.com"
    ops_email             = "ops@example.com"
    # A Calgary user pool sends through an identity in Canada (Central), see
    # modules/cognito.
    cognito_ses_email = {
      identity_arn = "arn:aws:ses:ca-central-1:123456789012:identity/example.com"
      from_address = "no-reply@example.com"
    }
    google_identity_provider = {
      client_id         = "test.apps.googleusercontent.com"
      client_secret_arn = "arn:aws:secretsmanager:ca-west-1:123456789012:secret:outpost/dev/idp/google"
    }
    apple_identity_provider = {
      services_id            = "com.example.outpost.signin"
      team_id                = "TEAMID"
      key_id                 = "KEYID"
      private_key_secret_arn = "arn:aws:secretsmanager:ca-west-1:123456789012:secret:outpost/dev/idp/apple"
    }
  }

  assert {
    condition     = length(module.waf) == 1
    error_message = "WAF should be created when enable_waf is true."
  }

  assert {
    condition     = local.shared_config["OPS_EMAIL"] == "ops@example.com" && local.shared_config["EMAIL_FROM"] == "hello@example.com"
    error_message = "OPS_EMAIL or EMAIL_FROM is not passed to the containers."
  }
}

run "applies_and_wires_environment" {
  command = apply

  assert {
    condition     = output.api_url == "http://${module.alb.dns_name}"
    error_message = "Without a certificate the API URL should be plain HTTP."
  }

  assert {
    condition     = contains(keys(local.shared_config), "SQS_QUEUE_URL_IDENTITY") && contains(keys(local.shared_config), "SQS_QUEUE_URL_PAYMENTS")
    error_message = "Queue URL env vars are missing."
  }

  assert {
    condition     = local.shared_config["AUTH_MODE"] == "cognito" && local.shared_config["APP_ENV"] == "dev"
    error_message = "AUTH_MODE or APP_ENV is wrong."
  }

  assert {
    condition     = length(module.waf) == 0
    error_message = "WAF must be off by default."
  }

  assert {
    condition     = !contains(keys(local.shared_config), "OPS_EMAIL") && !contains(keys(local.shared_config), "S3_ENDPOINT")
    error_message = "OPS_EMAIL must be unset by default, and S3_ENDPOINT never set in AWS."
  }

  # Photos: served from CloudFront's root (origin path /public), moderated by Rekognition.
  assert {
    condition     = local.shared_config["MEDIA_PUBLIC_BASE_URL"] == "https://${module.media.cdn_domain_name}" && local.shared_config["MEDIA_MODERATION"] == "rekognition"
    error_message = "MEDIA_PUBLIC_BASE_URL or MEDIA_MODERATION is wrong."
  }

  assert {
    condition     = local.shared_config["MEDIA_MODERATION_REGION"] == "us-west-2"
    error_message = "MEDIA_MODERATION_REGION must reach the API and the worker (ADR 0063)."
  }

  assert {
    condition     = contains(flatten([for s in data.aws_iam_policy_document.worker.statement : tolist(s.actions)]), "rekognition:DetectModerationLabels")
    error_message = "The worker policy must allow rekognition:DetectModerationLabels."
  }

  # Field encryption (ADR 0008).
  assert {
    condition     = aws_kms_key.fields.enable_key_rotation && aws_kms_alias.fields.name == "alias/outpost-dev-fields"
    error_message = "The field encryption key must exist with rotation on and alias alias/outpost-dev-fields."
  }

  assert {
    condition     = local.shared_config["FIELD_ENCRYPTION"] == "kms" && local.shared_config["FIELD_ENCRYPTION_KEY_ID"] == aws_kms_key.fields.arn
    error_message = "FIELD_ENCRYPTION or FIELD_ENCRYPTION_KEY_ID is wrong."
  }

  assert {
    condition = anytrue([
      for s in data.aws_iam_policy_document.api.statement :
      contains(tolist(s.actions), "kms:Decrypt") && contains(tolist(s.actions), "kms:Encrypt") && anytrue([
        for c in s.condition : c.variable == "kms:EncryptionContext:purpose" && contains(tolist(c.values), "sensitive_interests")
      ])
    ])
    error_message = "The API policy must allow kms:Encrypt and kms:Decrypt limited to the sensitive_interests encryption context."
  }

  # The worker reads private places for reminder emails, nothing else.
  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.worker.statement :
      !contains(tolist(s.actions), "kms:Encrypt") && alltrue([for c in s.condition : toset(c.values) == toset(["event_private_place"])])
      if contains(tolist(s.actions), "kms:Decrypt")
    ])
    error_message = "The worker may only decrypt, and only private places."
  }

  assert {
    condition = anytrue([
      for s in data.aws_iam_policy_document.api.statement : anytrue([
        for c in s.condition : contains(tolist(c.values), "event_private_place")
      ])
    ])
    error_message = "The API must be able to encrypt private places (ADR 0023)."
  }

  # Key policy: the account manages the key but cannot use it.
  assert {
    condition = alltrue([
      for a in jsondecode(local.fields_key_policy).Statement[0].Action :
      !contains(["kms:*", "kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey", "kms:CreateGrant"], a)
    ])
    error_message = "The account statement of the key policy must not allow using the key."
  }

  assert {
    condition = alltrue([
      for s in slice(jsondecode(local.fields_key_policy).Statement, 1, 3) :
      endswith(s.Condition.ArnEquals["aws:PrincipalArn"], "-task")
    ])
    error_message = "Only the task roles may use the field key."
  }

  # Every role carries the boundary (ADR 0025).
  assert {
    condition = alltrue([
      for b in concat(
        module.api.role_permissions_boundaries,
        module.worker.role_permissions_boundaries,
        module.migrate.role_permissions_boundaries,
        [module.scheduler.role_permissions_boundary, module.network.flow_log_role_permissions_boundary],
      ) : b == "arn:aws:iam::123456789012:policy/outpost-dev-workload-boundary"
    ])
    error_message = "A role is missing the permissions boundary."
  }
}

# Database sign-in (ADR 0022). Default: the app still uses the master secret.
run "app_uses_master_secret_by_default" {
  command = plan

  assert {
    condition     = !contains(keys(local.app_db_env), "DB_AUTH") && length(local.app_db_secret_arns) == 1
    error_message = "By default the API and worker must keep the RDS-managed secret and set no DB_AUTH."
  }

  assert {
    condition     = !anytrue([for s in data.aws_iam_policy_document.api.statement : contains(tolist(s.actions), "rds-db:connect")])
    error_message = "rds-db:connect must not be granted while db_auth is master."
  }
}

run "app_secret_reaches_its_consumers" {
  command = plan

  variables {
    app_secrets = {
      EXPO_ACCESS_TOKEN = {
        description = "Expo push access token"
        consumers   = ["api", "worker"]
      }
    }
  }

  assert {
    condition     = contains(keys(local.secrets_for.api), "EXPO_ACCESS_TOKEN") && contains(keys(local.secrets_for.worker), "EXPO_ACCESS_TOKEN")
    error_message = "EXPO_ACCESS_TOKEN must be injected into both the api and the worker tasks."
  }
}

run "app_uses_iam_auth_when_enabled" {
  command = plan

  variables {
    db_auth = "iam"
  }

  assert {
    condition     = local.app_db_env["DB_AUTH"] == "iam" && local.app_db_env["DB_USER"] == "outpost_app" && local.app_db_env["DB_REGION"] == "ca-west-1"
    error_message = "IAM mode must set DB_AUTH, DB_USER and DB_REGION on the API and worker."
  }

  assert {
    condition     = length(local.app_db_secrets) == 0 && length(local.app_db_secret_arns) == 0
    error_message = "IAM mode must not inject or allow reading the master secret for the API and worker."
  }

  assert {
    condition     = local.app_db_connect_arn == "arn:aws:rds-db:ca-west-1:123456789012:dbuser:db-TESTRESOURCEID/outpost_app"
    error_message = "rds-db:connect must be scoped to the outpost_app user on this instance."
  }

  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      anytrue([for s in doc.statement : contains(tolist(s.actions), "rds-db:connect")])
    ])
    error_message = "Both the API and the worker need rds-db:connect."
  }

  # Migrations keep the elevated user.
  assert {
    condition     = length(local.db_secrets) == 2
    error_message = "The migrate task must keep the master credentials."
  }
}

run "migrate_runs_its_own_image" {
  command = plan

  assert {
    condition     = endswith(local.migrate_image, ":test-migrate") && endswith(local.image, ":test")
    error_message = "The migrate task must use the -migrate image tag; the services the plain tag."
  }
}

# Map tiles (off by default, then wired to the web build's style URL).
run "map_tiles_off_by_default" {
  command = plan

  assert {
    condition     = length(module.map_tiles) == 0 && output.map_style_url == null
    error_message = "Map tiles must be off by default and map_style_url null."
  }
}

run "map_tiles_on" {
  command = apply

  variables {
    enable_map_tiles = true
  }

  assert {
    condition     = output.map_style_url == module.map_tiles[0].style_url && aws_ssm_parameter.map_style_url[0].name == "/outpost/dev/config/NEXT_PUBLIC_MAP_STYLE_URL"
    error_message = "map_style_url and its SSM parameter are not wired."
  }
}

# Personal data export (ADR 0051). Off until the owner chooses a retention:
# no bucket, no env vars, no permissions.
run "data_export_is_off_by_default" {
  command = plan

  assert {
    condition     = length(module.exports) == 0 && output.exports_bucket_name == null
    error_message = "Data export must be off by default: no exports bucket."
  }

  assert {
    condition     = !contains(keys(local.shared_config), "EXPORTS_BUCKET") && !contains(keys(local.shared_config), "DATA_EXPORT_RETENTION_HOURS")
    error_message = "EXPORTS_BUCKET and DATA_EXPORT_RETENTION_HOURS must be unset while the feature is off."
  }

  assert {
    condition = !anytrue([
      for d in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      anytrue([for s in d.statement : startswith(s.sid, "DataExport")])
    ])
    error_message = "No task role may get export permissions while the feature is off."
  }
}

run "data_export_on_gives_each_role_the_least_it_needs" {
  command = apply

  variables {
    data_export_retention_hours = 48
  }

  assert {
    condition     = local.shared_config["EXPORTS_BUCKET"] == module.exports[0].bucket_name && local.shared_config["DATA_EXPORT_RETENTION_HOURS"] == "48"
    error_message = "EXPORTS_BUCKET and DATA_EXPORT_RETENTION_HOURS must reach the containers together."
  }

  # The API can only read copies (it presigns a short link) ...
  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.api.statement :
      toset(s.actions) == toset(["s3:GetObject"]) && toset(s.resources) == toset([module.exports[0].objects_arn])
      if s.sid == "DataExportDownloads"
    ]) && anytrue([for s in data.aws_iam_policy_document.api.statement : s.sid == "DataExportDownloads"])
    error_message = "The API may only s3:GetObject on exports/*."
  }

  # ... and the worker can only write and delete them.
  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.worker.statement :
      toset(s.actions) == toset(["s3:PutObject", "s3:DeleteObject"]) && toset(s.resources) == toset([module.exports[0].objects_arn])
      if s.sid == "DataExportFiles"
    ]) && anytrue([for s in data.aws_iam_policy_document.worker.statement : s.sid == "DataExportFiles"])
    error_message = "The worker may only s3:PutObject and s3:DeleteObject on exports/*."
  }

  # Nobody else's statement touches the bucket: no listing, no bucket-wide grant.
  assert {
    condition = !anytrue([
      for d in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      anytrue([for s in d.statement : contains(s.resources, module.exports[0].bucket_arn) || contains(s.resources, "${module.exports[0].bucket_arn}/*")])
    ])
    error_message = "No task role may list or read the whole exports bucket."
  }
}

# Switching off safely: pause first (no retention, so no new copies or downloads,
# but the bucket stays so the app can still delete files), empty it, then remove it.
run "data_export_paused_keeps_the_bucket_but_not_the_retention" {
  command = apply

  variables {
    data_export_retention_hours = 48
    data_export_paused          = true
  }

  assert {
    condition     = local.shared_config["EXPORTS_BUCKET"] == module.exports[0].bucket_name && !contains(keys(local.shared_config), "DATA_EXPORT_RETENTION_HOURS")
    error_message = "Paused must keep EXPORTS_BUCKET and drop DATA_EXPORT_RETENTION_HOURS."
  }

  assert {
    condition     = anytrue([for s in data.aws_iam_policy_document.worker.statement : s.sid == "DataExportFiles"])
    error_message = "While paused the worker must still be able to delete files."
  }
}

run "data_export_rejects_a_bad_retention" {
  command = plan

  variables {
    data_export_retention_hours = 0
  }

  expect_failures = [var.data_export_retention_hours]
}

# HTTPS is mandatory outside dev (security review INF-2, INF-7).
run "prod_requires_a_certificate" {
  command = plan

  variables {
    environment           = "prod"
    app_url               = null
    cors_origins          = ["https://example.com"]
    cognito_callback_urls = ["https://example.com/auth/callback"]
  }

  expect_failures = [var.certificate_arn, var.api_domain_name, var.app_url]
}

run "prod_rejects_plain_http_urls" {
  command = plan

  variables {
    environment           = "prod"
    certificate_arn       = "arn:aws:acm:ca-west-1:123456789012:certificate/test"
    api_domain_name       = "api.example.com"
    app_url               = "http://example.com"
    cors_origins          = ["*"]
    cognito_callback_urls = ["http://example.com/auth/callback"]
    cognito_logout_urls   = ["http://example.com/"]
  }

  expect_failures = [var.app_url, var.cors_origins, var.cognito_callback_urls, var.cognito_logout_urls]
}

# B032: without app_url the API falls back to http://localhost:3000 for every
# link it sends, and nothing at start-up notices.
run "prod_requires_app_url" {
  command = plan

  variables {
    environment           = "prod"
    certificate_arn       = "arn:aws:acm:ca-west-1:123456789012:certificate/test"
    api_domain_name       = "api.example.com"
    app_url               = null
    cors_origins          = ["https://example.com"]
    cognito_callback_urls = ["https://example.com/auth/callback"]
    cognito_logout_urls   = ["https://example.com/"]
  }

  expect_failures = [var.app_url]
}

# Dev is deployed and sends real email, and the API refuses to start without a
# public https APP_URL outside a developer machine, so dev needs one too.
run "dev_requires_app_url" {
  command = plan

  variables {
    app_url = null
  }

  expect_failures = [var.app_url]
}

run "dev_rejects_a_localhost_app_url" {
  command = plan

  variables {
    app_url = "https://localhost:3000"
  }

  expect_failures = [var.app_url]
}

# The same values apps/api/src/config/env.spec.ts refuses: each would plan and
# then stop the tasks at start-up if Terraform let it through.
run "app_url_rejects_uppercase_localhost" {
  command = plan
  variables { app_url = "https://LOCALHOST" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_localhost_with_a_trailing_dot" {
  command = plan
  variables { app_url = "https://localhost./" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_localhost_subdomain" {
  command = plan
  variables { app_url = "https://app.localhost" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_private_ip" {
  command = plan
  variables { app_url = "https://10.0.0.5:8443" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_hex_loopback" {
  command = plan
  variables { app_url = "https://0x7f.1" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_an_ipv6_address" {
  command = plan
  variables { app_url = "https://[::1]" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_user_name_before_the_host" {
  command = plan
  variables { app_url = "https://user@example.com" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_path" {
  command = plan
  variables { app_url = "https://example.com/app" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_query" {
  command = plan
  variables { app_url = "https://example.com?x=1" }
  expect_failures = [var.app_url]
}

run "app_url_rejects_a_port_out_of_range" {
  command = plan
  variables { app_url = "https://example.com:70000" }
  expect_failures = [var.app_url]
}

run "app_url_accepts_an_origin_with_a_port_and_trailing_slash" {
  command = plan
  variables { app_url = "https://Dev.Example.com:8443/" }
}

run "dev_passes_app_url" {
  command = plan

  assert {
    condition     = local.shared_config["APP_URL"] == "https://dev.example.com"
    error_message = "APP_URL must reach the containers in dev."
  }
}

# The worker refuses to start without EMAIL_FROM outside a developer machine.
run "running_worker_requires_email_from" {
  command = plan

  variables {
    worker_desired_count = 1
  }

  expect_failures = [var.email_from]
}

run "running_worker_rejects_the_example_sender" {
  command = plan

  variables {
    worker_desired_count = 1
    email_from           = "replace-me@example.invalid"
  }

  expect_failures = [var.email_from]
}

# Before the first deploy the worker is at 0, and the placeholder is accepted.
run "stopped_worker_accepts_the_example_sender" {
  command = plan

  variables {
    email_from = "replace-me@example.invalid"
  }
}

run "prod_with_https" {
  command = apply

  variables {
    environment           = "prod"
    certificate_arn       = "arn:aws:acm:ca-west-1:123456789012:certificate/test"
    api_domain_name       = "api.example.com"
    app_url               = "https://example.com"
    cors_origins          = ["https://example.com"]
    cognito_callback_urls = ["https://example.com/auth/callback", "outpost://auth/callback"]
    cognito_logout_urls   = ["https://example.com/", "outpost://auth/signed-out"]
  }

  assert {
    condition     = output.api_url == "https://api.example.com"
    error_message = "The API URL should be https on the API domain."
  }

  assert {
    condition     = length(module.waf) == 1
    error_message = "WAF must be on by default outside dev."
  }

  # The mobile app's sign-out redirect, which the app opens so the managed login
  # forgets the last person. Whether Cognito accepts a custom scheme here is UNVERIFIED.
  assert {
    condition     = contains(module.cognito.logout_urls, "outpost://auth/signed-out")
    error_message = "The app client must list the mobile sign-out redirect."
  }
}

# B094: the Postgres log group must get the environment's retention, not the
# rds module's 30 day default.
run "log_retention_reaches_the_database_log_group" {
  command = plan

  variables {
    log_retention_days = 90
  }

  assert {
    condition     = module.rds.log_retention_days == 90
    error_message = "The Postgres log group must use the environment's log_retention_days."
  }
}

# B093: without s3:ListBucket, S3 returns 403 (not 404) for a missing upload.
# Both task roles need it, and the workload boundary must allow it too.
run "task_roles_can_list_the_media_bucket" {
  command = plan

  assert {
    condition = alltrue([
      for d in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      anytrue([for st in d.statement : contains(st.actions, "s3:ListBucket") && length(st.condition) == 0])
    ])
    error_message = "The API and worker roles need s3:ListBucket on the media bucket, with no s3:prefix condition."
  }
}

# Event recap photos (ADR 0050): the API reads recaps/* (to presign links), the
# worker writes and deletes them, and no other statement reaches recaps/.
run "recap_photos_give_each_role_the_least_it_needs" {
  command = apply

  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.api.statement :
      toset(s.actions) == toset(["s3:GetObject"]) && toset(s.resources) == toset([module.media.recaps_objects_arn])
      if s.sid == "RecapPhotoLinks"
    ]) && anytrue([for s in data.aws_iam_policy_document.api.statement : s.sid == "RecapPhotoLinks"])
    error_message = "The API may only s3:GetObject on recaps/*."
  }

  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.worker.statement :
      toset(s.actions) == toset(["s3:PutObject", "s3:DeleteObject"]) && toset(s.resources) == toset([module.media.recaps_objects_arn])
      if s.sid == "RecapPhotoFiles"
    ]) && anytrue([for s in data.aws_iam_policy_document.worker.statement : s.sid == "RecapPhotoFiles"])
    error_message = "The worker may only s3:PutObject and s3:DeleteObject on recaps/*."
  }

  assert {
    condition = !anytrue([
      for d in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      anytrue([
        for s in d.statement : contains(s.resources, module.media.recaps_objects_arn)
        if !contains(["RecapPhotoLinks", "RecapPhotoFiles"], s.sid)
      ])
    ])
    error_message = "Only the recap statements may name recaps/*."
  }
}

# Backups, log retention and deletion protection have floors outside dev
# (ADR 0042).
run "prod_rejects_weak_retention" {
  command = plan

  variables {
    environment              = "prod"
    certificate_arn          = "arn:aws:acm:ca-west-1:123456789012:certificate/test"
    api_domain_name          = "api.example.com"
    app_url                  = "https://example.com"
    cors_origins             = ["https://example.com"]
    cognito_callback_urls    = ["https://example.com/auth/callback"]
    cognito_logout_urls      = ["https://example.com/"]
    db_backup_retention_days = 7
    log_retention_days       = 30
    deletion_protection      = false
  }

  expect_failures = [var.db_backup_retention_days, var.log_retention_days, var.deletion_protection]
}

# B091: the per-IP rate limit is a setting, because the web app calls the API
# from its own server addresses.
run "waf_rate_limit_is_configurable" {
  command = plan

  variables {
    enable_waf                   = true
    waf_rate_limit_per_5_minutes = 20000
  }

  assert {
    condition     = module.waf[0].rate_limit_per_5_minutes == 20000
    error_message = "The WAF rate rule must use waf_rate_limit_per_5_minutes."
  }
}

# Service alarms (ADR 0043).
run "alarms_are_wired" {
  command = plan

  assert {
    condition     = length(aws_cloudwatch_log_metric_filter.app_errors) == 2 && length(aws_cloudwatch_metric_alarm.app_errors) == 2
    error_message = "Expected an error metric filter and alarm for both the API and the worker."
  }

  assert {
    condition     = length(aws_cloudwatch_metric_alarm.api_no_healthy_hosts) == 0
    error_message = "With api_desired_count 0 there should be no healthy-host alarm."
  }

  assert {
    condition     = length(aws_sns_topic_subscription.alerts_oncall) == 0
    error_message = "No on-call subscription without oncall_endpoint_secret_arn."
  }
}

run "alarms_page_on_call" {
  command = plan

  variables {
    api_desired_count          = 1
    oncall_endpoint_secret_arn = "arn:aws:secretsmanager:ca-west-1:123456789012:secret:outpost/dev/oncall/endpoint"
  }

  assert {
    condition     = length(aws_cloudwatch_metric_alarm.api_no_healthy_hosts) == 1
    error_message = "A running API needs a healthy-host alarm."
  }

  assert {
    condition     = module.alb.health_check_path == "/health"
    error_message = "The target group must check liveness (/health), not readiness, so a database outage does not replace every task (ADR 0055)."
  }

  assert {
    condition     = length(aws_sns_topic_subscription.alerts_oncall) == 1 && aws_sns_topic_subscription.alerts_oncall[0].protocol == "https"
    error_message = "The on-call endpoint should be subscribed over HTTPS."
  }
}

# Payment failures a person must act on (ADR 0032, docs/operations/payments-alarms.md).
run "payment_alarms_are_wired" {
  command = plan

  assert {
    condition     = length(aws_cloudwatch_metric_alarm.payments) == 21 && length(aws_cloudwatch_log_metric_filter.payments) == 42
    error_message = "Expected twenty-one payment alarms (the dispute alarm included), each fed by a filter on the API and the worker log groups."
  }

  # A refund the bank returned, and a payout that held money back for refunds
  # still owed, each need a person (open-questions.md, payments follow-ups).
  assert {
    condition = alltrue([
      for m in ["payment_refund_returned", "payout_withheld_for_refunds", "payment_cancel_given_up", "payment_refund_succeeded_after_failure", "payment_refund_late_unchecked"] :
      contains([for a in local.payment_alarms : a.message], m)
    ])
    error_message = "payment_refund_returned, payout_withheld_for_refunds, payment_cancel_given_up, payment_refund_succeeded_after_failure and payment_refund_late_unchecked should each have a payment alarm."
  }

  assert {
    condition     = aws_cloudwatch_log_metric_filter.payments["reconciliation-mismatch-worker"].pattern == "{ ($.level >= 50) && ($.msg = \"payments_reconciliation_mismatch\") }"
    error_message = "The reconciliation filter should match the exact error-level message."
  }

  assert {
    condition = alltrue([
      for k, f in aws_cloudwatch_log_metric_filter.payments :
      f.metric_transformation[0].name == aws_cloudwatch_metric_alarm.payments[local.payment_alarm_filters[k].alarm].metric_name
    ])
    error_message = "Every payment filter should publish to the metric its alarm reads."
  }

  assert {
    condition = alltrue([
      for a in aws_cloudwatch_metric_alarm.payments :
      a.threshold == 0 && a.comparison_operator == "GreaterThanThreshold" && contains(a.alarm_actions, aws_sns_topic.alerts.arn) && contains(a.ok_actions, aws_sns_topic.alerts.arn)
    ])
    error_message = "A single payment failure line should alarm, on the alerts topic, with its OK."
  }

  # The filters match fixed strings in the app. If one is renamed or removed
  # there, its alarm would never fire again, so fail here instead.
  assert {
    condition = alltrue([
      for a in local.payment_alarms :
      anytrue([
        for f in fileset("${path.module}/../../../apps/api/src/payments", "*.ts") :
        strcontains(file("${path.module}/../../../apps/api/src/payments/${f}"), "'${a.message}'")
        if !endswith(f, ".spec.ts")
      ])
    ])
    error_message = "A payment alarm matches a log message that no longer appears in apps/api/src/payments."
  }
}

# Secrets that are turned on in steps (feature_secrets): off, created, then
# the last step. The rule lives in this module so the three env roots cannot
# drift apart; they only pass their variables through.
run "feature_secrets_are_off_by_default" {
  command = plan

  assert {
    condition     = local.shared_config["PAYMENTS_PROVIDER"] == "none"
    error_message = "PAYMENTS_PROVIDER must be none unless payments is stripe."
  }

  assert {
    condition     = length(aws_secretsmanager_secret.app) == 0
    error_message = "No app secret may be created while every feature is off."
  }

  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      length([for s in doc.statement : s if s.sid == "ReadSecrets"]) == 1
    ])
    error_message = "With db_auth = master both task roles must be allowed to read the database secret."
  }
}

# "created": the secret exists so its value can be put in, and no task reads
# it, or an empty one would stop the task starting.
run "a_created_secret_is_read_by_no_task" {
  command = plan

  variables {
    feature_secrets = {
      visitor_address        = "created"
      payments               = "created"
      stripe_connect_webhook = "created"
      places                 = "created"
    }
  }

  assert {
    condition     = join(" ", sort(keys(aws_secretsmanager_secret.app))) == "GOOGLE_MAPS_API_KEY STRIPE_CONNECT_WEBHOOK_SECRET STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET VISITOR_ADDRESS_SECRET"
    error_message = "Every secret at the created step must exist so its value can be put in."
  }

  assert {
    condition     = length(local.secrets_for.api) == 0 && length(local.secrets_for.worker) == 0
    error_message = "A secret at the created step must not be injected into any task."
  }

  assert {
    condition     = local.shared_config["PAYMENTS_PROVIDER"] == "none"
    error_message = "PAYMENTS_PROVIDER must stay none until payments is stripe."
  }
}

run "feature_secrets_reach_their_consumers_at_the_last_step" {
  command = plan

  variables {
    feature_secrets = {
      visitor_address        = "on"
      payments               = "stripe"
      stripe_connect_webhook = "on"
      places                 = "google"
    }
  }

  assert {
    condition     = local.shared_config["PAYMENTS_PROVIDER"] == "stripe"
    error_message = "PAYMENTS_PROVIDER must be stripe when payments is stripe."
  }

  assert {
    condition     = join(" ", sort(keys(local.secrets_for.api))) == "GOOGLE_MAPS_API_KEY STRIPE_CONNECT_WEBHOOK_SECRET STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET VISITOR_ADDRESS_SECRET"
    error_message = "The api must read all five secrets at the last step."
  }

  # The worker refuses to start on stripe without both; the other three are
  # read by the api alone.
  assert {
    condition     = join(" ", sort(keys(local.secrets_for.worker))) == "STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET"
    error_message = "The worker must read the two Stripe secrets and nothing else."
  }
}

# The emergency stop for payments is one line, payments = created
# (docs/operations/rollback.md). It must plan with the connect webhook secret
# still on, keep every secret, and leave no task reading a Stripe secret.
run "payments_can_be_stopped_while_the_connect_webhook_secret_is_on" {
  command = plan

  variables {
    feature_secrets = {
      payments               = "created"
      stripe_connect_webhook = "on"
    }
  }

  assert {
    condition     = local.shared_config["PAYMENTS_PROVIDER"] == "none"
    error_message = "payments = created must turn the payment provider off."
  }

  assert {
    condition     = join(" ", sort(keys(aws_secretsmanager_secret.app))) == "STRIPE_CONNECT_WEBHOOK_SECRET STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET"
    error_message = "Stopping payments must not delete a secret."
  }

  assert {
    condition     = length(local.secrets_for.api) == 0 && length(local.secrets_for.worker) == 0
    error_message = "No task may read a Stripe secret while payments is stopped."
  }
}

run "the_connect_webhook_secret_cannot_be_on_with_payments_off" {
  command = plan

  variables {
    feature_secrets = {
      stripe_connect_webhook = "on"
    }
  }

  expect_failures = [var.feature_secrets]
}

run "a_feature_secret_rejects_a_step_it_does_not_have" {
  command = plan

  variables {
    feature_secrets = {
      payments = "on"
    }
  }

  expect_failures = [var.feature_secrets]
}

run "a_feature_secret_cannot_also_be_an_app_secret" {
  command = plan

  variables {
    app_secrets = {
      STRIPE_SECRET_KEY = {
        description = "Stripe secret API key"
        consumers   = ["api", "worker"]
      }
    }
  }

  expect_failures = [var.app_secrets]
}

# IAM refuses a policy statement with no Resource, and the apply then stops
# part-way. These look at the statements Terraform builds, not at the policy
# JSON (the mocked provider does not render it), so they show the statement
# is left out, not what IAM accepts.
run "no_secret_statement_when_there_is_no_secret_to_read" {
  command = plan

  variables {
    db_auth = "iam"
  }

  assert {
    condition = alltrue([
      for doc in [data.aws_iam_policy_document.api, data.aws_iam_policy_document.worker] :
      length([for s in doc.statement : s if s.sid == "ReadSecrets"]) == 0
    ])
    error_message = "With db_auth = iam and no app secret, neither task role may carry a ReadSecrets statement: it would have no Resource."
  }
}

run "only_the_api_gets_a_secret_statement_for_the_places_key" {
  command = plan

  variables {
    db_auth = "iam"
    feature_secrets = {
      places = "google"
    }
  }

  assert {
    condition     = length([for s in data.aws_iam_policy_document.api.statement : s if s.sid == "ReadSecrets"]) == 1
    error_message = "The api must be allowed to read the Places key."
  }

  assert {
    condition     = length([for s in data.aws_iam_policy_document.worker.statement : s if s.sid == "ReadSecrets"]) == 0
    error_message = "The worker has no secret to read, so it must carry no ReadSecrets statement."
  }
}

# Fee and payout settings: only what is given is set, so the app's defaults
# (apps/api/src/config/env.ts) stay the single source for the rest.
run "payment_settings_are_left_to_the_app_by_default" {
  command = plan

  assert {
    condition = alltrue([
      for k in keys(local.shared_config) : !startswith(k, "PAYOUT_") && k != "PAYMENTS_SERVICE_FEE_BPS"
    ])
    error_message = "No fee or payout setting may be set unless payment_settings gives it."
  }
}

run "payment_settings_reach_the_api_and_the_worker" {
  command = plan

  variables {
    payment_settings = {
      service_fee_bps            = 750
      payout_dispute_buffer_days = 10
    }
  }

  assert {
    condition     = local.shared_config["PAYMENTS_SERVICE_FEE_BPS"] == "750"
    error_message = "service_fee_bps must become PAYMENTS_SERVICE_FEE_BPS."
  }

  assert {
    condition     = local.shared_config["PAYOUT_DISPUTE_BUFFER_DAYS"] == "10"
    error_message = "payout_dispute_buffer_days must become PAYOUT_DISPUTE_BUFFER_DAYS."
  }

  assert {
    condition     = !contains(keys(local.shared_config), "PAYOUT_EARLY_SHARE_BPS")
    error_message = "A setting that was left out must not be set."
  }
}

run "payment_settings_reject_a_fee_over_100_percent" {
  command = plan

  variables {
    payment_settings = {
      service_fee_bps = 10001
    }
  }

  expect_failures = [var.payment_settings]
}

run "payment_settings_reject_a_fraction" {
  command = plan

  variables {
    payment_settings = {
      payout_early_min_events = 1.5
    }
  }

  expect_failures = [var.payment_settings]
}

run "the_worker_can_run_a_one_off_command" {
  command = plan

  assert {
    condition     = output.worker_task.task_definition_family != output.migrate_task.task_definition_family
    error_message = "worker_task must name the worker's task definition, not the migrate one."
  }

  assert {
    condition     = sort(keys(output.worker_task)) == sort(keys(output.migrate_task))
    error_message = "worker_task must have the same shape as migrate_task (scripts/deploy/run-one-off-task.sh takes either)."
  }
}
