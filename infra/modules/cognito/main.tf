# Cognito user pool for Outpost (ADR 0004, ADR 0011, ADR 0013).
#
# - Sign-in with email as the user name.
# - Passwordless email one-time code (EMAIL_OTP) as a first factor, through
#   choice-based sign-in (sign_in_policy), which needs the Essentials tier.
# - Google and Sign in with Apple, created only when their credentials are
#   supplied (both need developer accounts that do not exist yet).
# - No Lambda triggers: the API creates the user row and runs the 18+ check
#   (ADR 0011).
# - MFA is off and threat protection is off by default (ADR 0025): sign-in is
#   passwordless, and threat protection needs the paid Plus tier.

locals {
  # var.ses_email is sensitive (it holds addresses). Whether it is set, and
  # which Region its identity is in, are not secrets, and the pool's shape
  # and the check below depend on them, so those two facts are unmarked.
  ses_email = nonsensitive(var.ses_email != null)

  # Cognito requires PASSWORD in the allowed list (UNVERIFIED; it is how the
  # API and console behave as of 2026-09). The app does not offer passwords at
  # launch (ADR 0013); it uses EMAIL_OTP.
  #
  # EMAIL_OTP needs the pool to send email through Amazon SES in DEVELOPER
  # mode (UNVERIFIED). Until an SES identity is verified, EMAIL_OTP is left out
  # so the pool can still be created.
  first_auth_factors = local.ses_email ? ["PASSWORD", "EMAIL_OTP"] : ["PASSWORD"]

  google_enabled = var.google != null
  apple_enabled  = var.apple != null

  # Which SES Region a user pool may send from depends on the pool's Region.
  # Canada West (Calgary) is an "Alternate Region" pool: with its own SES
  # configuration the verified identity must be in Canada (Central), and that
  # identity's sending authorization policy must trust
  # cognito-idp.ca-west-1.amazonaws.com. Checked 2026-12-22:
  # https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-email.html#user-pool-email-developer-region-mapping
  # Only Regions this project may use are listed. Others are not checked.
  ses_identity_region_for_pool = {
    "ca-west-1" = "ca-central-1"
  }
  ses_identity_region = local.ses_email ? nonsensitive(try(split(":", var.ses_email.identity_arn)[3], "")) : ""
}

# A warning, not an error: the table above is AWS's as of the date in the
# comment, and SES itself has since opened in Calgary, so AWS may relax it.
check "ses_identity_region" {
  assert {
    condition = (
      !local.ses_email ||
      lookup(local.ses_identity_region_for_pool, data.aws_region.current.region, local.ses_identity_region) == local.ses_identity_region
    )
    error_message = "ses_email.identity_arn is in ${local.ses_identity_region}, but a user pool in ${data.aws_region.current.region} sends through an SES identity in ${lookup(local.ses_identity_region_for_pool, data.aws_region.current.region, "the same Region")} (infra/modules/cognito/README.md)."
  }
}

resource "aws_cognito_user_pool" "this" {
  name                = var.name
  deletion_protection = var.deletion_protection ? "ACTIVE" : "INACTIVE"
  user_pool_tier      = var.threat_protection_mode == "OFF" ? var.user_pool_tier : "PLUS"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  sign_in_policy {
    allowed_first_auth_factors = local.first_auth_factors
  }

  # Applies only if passwords are ever used.
  password_policy {
    minimum_length                   = 14
    require_lowercase                = false
    require_uppercase                = false
    require_numbers                  = false
    require_symbols                  = false
    temporary_password_validity_days = 3
  }

  mfa_configuration = "OFF"

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  # Profile data lives in Postgres, not in Cognito attributes (ADR 0004).
  schema {
    name                     = "email"
    attribute_data_type      = "String"
    required                 = true
    mutable                  = true
    developer_only_attribute = false

    string_attribute_constraints {
      min_length = 3
      max_length = 254
    }
  }

  email_configuration {
    email_sending_account  = local.ses_email ? "DEVELOPER" : "COGNITO_DEFAULT"
    source_arn             = local.ses_email ? var.ses_email.identity_arn : null
    from_email_address     = local.ses_email ? var.ses_email.from_address : null
    reply_to_email_address = local.ses_email ? var.ses_email.reply_to_address : null
  }

  user_pool_add_ons {
    advanced_security_mode = var.threat_protection_mode
  }

  lifecycle {
    # Schema attributes cannot be changed after creation.
    ignore_changes = [schema]
  }
}

# Hosted domain. Web and mobile both send people to its sign-in pages
# (/oauth2/authorize); neither app draws its own sign-in form.
resource "aws_cognito_user_pool_domain" "this" {
  count = var.domain_prefix == null ? 0 : 1

  domain       = var.domain_prefix
  user_pool_id = aws_cognito_user_pool.this.id

  # 2 = managed login. The classic hosted UI (1) has no email-code step:
  # passwordless sign-in exists only in managed login, which needs the
  # Essentials or Plus tier. Checked 2026-12-22:
  # https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html
  # The setting applies to every app client on the domain.
  managed_login_version = 2
}

# Managed login serves no pages for an app client made through the API until
# the client has a branding style (same page as above). This one takes
# Cognito's default look; Outpost's colours and logo come later through
# `settings` and `asset`.
resource "aws_cognito_managed_login_branding" "web" {
  count = var.domain_prefix == null ? 0 : 1

  user_pool_id = aws_cognito_user_pool.this.id
  client_id    = aws_cognito_user_pool_client.web.id

  use_cognito_provided_values = true
}

# ---------------------------------------------------------------------------
# Federated identity providers (optional)
#
# Their secrets are stored in Secrets Manager out of band and read here, so the
# value ends up in Terraform state (which is encrypted and private).
# ---------------------------------------------------------------------------

data "aws_secretsmanager_secret_version" "google_client_secret" {
  count = local.google_enabled ? 1 : 0

  secret_id = var.google.client_secret_arn
}

resource "aws_cognito_identity_provider" "google" {
  count = local.google_enabled ? 1 : 0

  user_pool_id  = aws_cognito_user_pool.this.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google.client_id
    client_secret    = data.aws_secretsmanager_secret_version.google_client_secret[0].secret_string
    authorize_scopes = "openid email profile"
  }

  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    username       = "sub"
  }
}

data "aws_secretsmanager_secret_version" "apple_private_key" {
  count = local.apple_enabled ? 1 : 0

  secret_id = var.apple.private_key_secret_arn
}

resource "aws_cognito_identity_provider" "apple" {
  count = local.apple_enabled ? 1 : 0

  user_pool_id  = aws_cognito_user_pool.this.id
  provider_name = "SignInWithApple"
  provider_type = "SignInWithApple"

  provider_details = {
    client_id        = var.apple.services_id
    team_id          = var.apple.team_id
    key_id           = var.apple.key_id
    private_key      = data.aws_secretsmanager_secret_version.apple_private_key[0].secret_string
    authorize_scopes = "email name"
  }

  attribute_mapping = {
    email    = "email"
    username = "sub"
  }
}

# ---------------------------------------------------------------------------
# Public app client for web (and later mobile): authorization code flow with
# PKCE, no client secret. Cognito accepts PKCE on any code-flow request; it has
# no setting to make PKCE mandatory per client (UNVERIFIED), so the clients
# must always send a code_challenge.
# ---------------------------------------------------------------------------

resource "aws_cognito_user_pool_client" "web" {
  name         = "${var.name}-web"
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret = false

  # USER_AUTH is choice-based sign-in (EMAIL_OTP and others). Managed login
  # needs it on the client to offer the email code.
  explicit_auth_flows = [
    "ALLOW_USER_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
  ]

  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = var.callback_urls
  logout_urls                          = var.logout_urls

  supported_identity_providers = concat(
    ["COGNITO"],
    aws_cognito_identity_provider.google[*].provider_name,
    aws_cognito_identity_provider.apple[*].provider_name,
  )

  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = var.refresh_token_validity_days

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}

data "aws_region" "current" {}
