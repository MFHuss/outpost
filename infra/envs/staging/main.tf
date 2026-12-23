# staging: pre-production mirror of prod (Stripe test mode).
# NOT APPLIED YET: the environment strategy is an open question
# (docs/open-questions.md). Only dev is expected to be always on at first.

locals {
  environment = "staging"

  # Fixed settings for this environment. The same as prod apart from the
  # network range, so that what passes here behaves the same there.
  settings = {
    vpc_cidr_block                 = "10.41.0.0/16"
    deletion_protection            = true
    force_destroy                  = false
    db_skip_final_snapshot         = false
    db_backup_retention_days       = 35 # the RDS maximum (ADR 0042)
    db_multi_az                    = false
    secret_recovery_window_days    = 30
    log_level                      = "info"
    log_retention_days             = 90
    enable_execute_command         = false
    field_key_deletion_window_days = 30
  }
}

module "outpost" {
  source = "../../modules/environment"

  environment    = local.environment
  vpc_cidr_block = local.settings.vpc_cidr_block

  image_tag            = var.image_tag
  api_desired_count    = var.api_desired_count
  worker_desired_count = var.worker_desired_count

  cors_origins                 = var.cors_origins
  certificate_arn              = var.certificate_arn
  api_domain_name              = var.api_domain_name
  enable_waf                   = var.enable_waf
  waf_rate_limit_per_5_minutes = var.waf_rate_limit_per_5_minutes

  db_auth                = var.db_auth
  enable_map_tiles       = var.enable_map_tiles
  map_tiles_cors_origins = var.map_tiles_cors_origins

  data_export_retention_hours = var.data_export_retention_hours
  data_export_paused          = var.data_export_paused

  cognito_domain_prefix    = var.cognito_domain_prefix
  cognito_callback_urls    = var.cognito_callback_urls
  cognito_logout_urls      = var.cognito_logout_urls
  cognito_ses_email        = var.cognito_ses_email
  app_url                  = var.app_url
  email_from               = var.email_from
  ops_email                = var.ops_email
  google_identity_provider = var.google_identity_provider
  apple_identity_provider  = var.apple_identity_provider

  deletion_protection            = local.settings.deletion_protection
  force_destroy                  = local.settings.force_destroy
  db_skip_final_snapshot         = local.settings.db_skip_final_snapshot
  db_backup_retention_days       = local.settings.db_backup_retention_days
  db_multi_az                    = local.settings.db_multi_az
  secret_recovery_window_days    = local.settings.secret_recovery_window_days
  log_level                      = local.settings.log_level
  log_retention_days             = local.settings.log_retention_days
  enable_execute_command         = local.settings.enable_execute_command
  field_key_deletion_window_days = local.settings.field_key_deletion_window_days

  alert_email                = var.alert_email
  oncall_endpoint_secret_arn = var.oncall_endpoint_secret_arn

  # The API and the worker refuse to start in staging without a push token
  # (mobile review MOB-9). Terraform creates the secret empty: put the value
  # in Secrets Manager by hand before the first task starts (README step 7).
  app_secrets = merge(
    {
      EXPO_ACCESS_TOKEN = {
        description = "Expo push access token (api sends, worker sends)"
        consumers   = ["api", "worker"]
      }
    },
    # Optional (ADR 0058). Created without consumers first, so an empty secret
    # never blocks a task; handed to the API only once its value is set.
    var.visitor_address_secret == "off" ? {} : {
      VISITOR_ADDRESS_SECRET = {
        description = "Signs visitor addresses from the web server to the API (same value in Vercel)"
        consumers   = var.visitor_address_secret == "on" ? ["api"] : []
      }
    },
    # Paid events (ADR 0030), in the same three steps: the secrets are created
    # without consumers first, so an empty one never blocks a task.
    var.payments == "off" ? {} : {
      STRIPE_SECRET_KEY = {
        description = "Stripe secret API key (sk_test_... outside prod)"
        consumers   = var.payments == "stripe" ? ["api", "worker"] : []
      }
      STRIPE_WEBHOOK_SECRET = {
        description = "Signing secret of the Stripe webhook endpoint (whsec_...)"
        consumers   = var.payments == "stripe" ? ["api", "worker"] : []
      }
    },
    # Venue search (Google Places), in the same three steps. Without the key
    # the API searches only the venues already in its database, and a deploy
    # seeds none, so hosts find no venue at all.
    var.places == "off" ? {} : {
      GOOGLE_MAPS_API_KEY = {
        description = "Google Maps Platform API key for Places search (server side only)"
        consumers   = var.places == "google" ? ["api"] : []
      }
    },
  )

  payments_provider = var.payments == "stripe" ? "stripe" : "none"
  payment_settings  = var.payment_settings
}
