# Copy to dev.tfvars (ignored by git) and adjust:
#   terraform plan -var-file=dev.tfvars
# Every value here is optional; the defaults in variables.tf work for a first
# apply.

region = "ca-west-1"

# Leave at 0 for the first apply. After CI has pushed an image and the app
# secrets have values, set the tag and scale to 1.
image_tag            = "not-built-yet"
api_desired_count    = 0
worker_desired_count = 0

cors_origins          = ["http://localhost:3000"]
cognito_callback_urls = ["http://localhost:3000/auth/callback"]
cognito_logout_urls   = ["http://localhost:3000/", "outpost://auth/signed-out"]

# Must be unique in the region. Needed for Google and Apple sign-in.
# cognito_domain_prefix = "outpost-dev-<something-unique>"

# After an SES identity is verified (enables email one-time codes):
# cognito_ses_email = {
#   identity_arn = "arn:aws:ses:ca-west-1:<account-id>:identity/example.com"
#   from_address = "Outpost <no-reply@example.com>"
# }

# After a Google OAuth client exists and its secret is stored in Secrets
# Manager as plain text:
# google_identity_provider = {
#   client_id         = "<client-id>.apps.googleusercontent.com"
#   client_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/dev/idp/google-client-secret-XXXXXX"
# }

# After an Apple developer account exists and the .p8 key is stored in
# Secrets Manager as plain text:
# apple_identity_provider = {
#   services_id            = "com.example.outpost.signin"
#   team_id                = "<team-id>"
#   key_id                 = "<key-id>"
#   private_key_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/dev/idp/apple-private-key-XXXXXX"
# }

# certificate_arn = "arn:aws:acm:ca-west-1:<account-id>:certificate/<id>"
# api_domain_name = "api-dev.example.com" # with certificate_arn
# enable_waf      = true                  # off by default in dev

# Own database role with IAM auth (ADR 0022). Keep "master" until the deployed
# API supports DB_AUTH=iam and a migrate run has created the role.
db_auth = "master"

# Self-hosted map tiles; then run scripts/maps/publish-calgary-tiles.sh.
enable_map_tiles = false

# Personal data export (ADR 0051). Left unset, the feature is off: no bucket,
# and the API answers 503. Set it only once the owner has chosen how long a copy
# is kept (docs/open-questions.md, OQ-5).
# data_export_retention_hours = <hours>

# alert_email = "alerts@example.com"

# App email through SES (needs a verified identity), and where report alerts go:
# email_from = "hello@example.com"
# ops_email  = "ops@example.com"

# On-call paging for alarms (ADR 0043): store the paging tool's HTTPS
# integration URL as a secret under outpost/dev/oncall/ and name it here.
# oncall_endpoint_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/dev/oncall/endpoint-AbCdEf"
