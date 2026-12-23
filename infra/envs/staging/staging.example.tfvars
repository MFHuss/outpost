# Copy to staging.tfvars (ignored by git) and fill in. This environment is not
# applied yet; see README.md.

region = "ca-west-1"

image_tag            = "not-built-yet"
api_desired_count    = 0
worker_desired_count = 0

# Required here (no localhost defaults outside dev).
app_url      = "https://staging.example.com"
cors_origins = ["https://staging.example.com"]
# The outpost:// entries are the mobile app's (apps/mobile/src/lib/cognito.ts).
cognito_callback_urls = ["https://staging.example.com/auth/callback", "outpost://auth/callback"]
cognito_logout_urls   = ["https://staging.example.com/", "outpost://auth/signed-out"]

# Always needed: web and mobile sign-in both go through the Cognito hosted
# domain, and the web app's COGNITO_DOMAIN comes from it. Must be unique in the region.
cognito_domain_prefix = "outpost-staging-<something-unique>"
# cognito_ses_email = {
#   identity_arn = "arn:aws:ses:ca-west-1:<account-id>:identity/example.com"
#   from_address = "Outpost <no-reply@example.com>"
# }
# google_identity_provider = { client_id = "...", client_secret_arn = "arn:aws:secretsmanager:..." }
# apple_identity_provider  = { services_id = "...", team_id = "...", key_id = "...", private_key_secret_arn = "arn:aws:secretsmanager:..." }

# HTTPS is required here: terraform refuses to plan without both.
certificate_arn = "arn:aws:acm:ca-west-1:<account-id>:certificate/<id>"
api_domain_name = "api-staging.example.com"

# WAF is on by default. Set false only if it is not available in the region.
# enable_waf = false

# Own database role with IAM auth (ADR 0022). Keep "master" until the deployed
# API supports DB_AUTH=iam and a migrate run has created the role.
db_auth = "master"

# Self-hosted map tiles; then run scripts/maps/publish-calgary-tiles.sh.
enable_map_tiles = false

# Required, and left out here on purpose: the region that checks photos (ADR
# 0063). No Canadian region offers the check, so the owner decides first whether
# photos may leave Canada for it (docs/open-questions.md). Plans fail until set.
# media_moderation_region = "<region>"

# Personal data export (ADR 0051). Left unset, the feature is off: no bucket,
# and the API answers 503. Set it only once the owner has chosen how long a copy
# is kept (docs/open-questions.md, OQ-5).
# data_export_retention_hours = <hours>

# alert_email = "alerts@example.com"

# App email through SES (needs a verified identity). The worker refuses to start
# without it, so Terraform refuses a worker_desired_count above 0 while this is
# unset or still the placeholder below. Replace it with the verified sender.
email_from = "replace-me@example.invalid"
# Where report alerts go (sent from email_from):
# ops_email  = "ops@example.com"

# On-call paging for alarms (ADR 0043): store the paging tool's HTTPS
# integration URL as a secret under outpost/staging/oncall/ and name it here.
# oncall_endpoint_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/staging/oncall/endpoint-AbCdEf"
