# dev: shared development environment (Stripe test mode). The only
# environment expected to be always on at first.

locals {
  environment = "dev"

  # Fixed settings for this environment. staging and prod differ only here.
  #
  # secret_recovery_window_days is 7, the shortest AWS allows short of
  # deleting at once. The pipeline applies without asking, so with 0 a TFVARS
  # that lost a line (payments, places, ...) would delete a filled secret for
  # good. The cost: a deleted secret's name stays taken for 7 days, so
  # creating it again (or rebuilding dev after a destroy) fails until it is
  # restored or deleted for good by hand (infra/envs/dev/README.md).
  settings = {
    vpc_cidr_block                 = "10.40.0.0/16"
    deletion_protection            = false
    force_destroy                  = true
    db_skip_final_snapshot         = true
    db_backup_retention_days       = 7
    db_multi_az                    = false
    secret_recovery_window_days    = 7
    log_level                      = "debug"
    log_retention_days             = 14
    enable_execute_command         = true
    field_key_deletion_window_days = 7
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

  # Photos leave Canada for this check; agreed by the owner on 2026-12-22 (ADR 0063).
  media_moderation_region = "us-west-2"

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

  # Secrets a person fills in by hand, each turned on in three applies. The
  # rule (off, created, then on) lives in modules/environment and is tested
  # there. Dev's web app is a Vercel preview, which shares its variables with
  # staging's (infra/README.md).
  feature_secrets = {
    visitor_address        = var.visitor_address_secret
    payments               = var.payments
    stripe_connect_webhook = var.stripe_connect_webhook
    places                 = var.places
  }

  payment_settings = var.payment_settings
}
