# Copy to dev.tfvars (ignored by git) and adjust:
#   terraform plan -var-file=dev.tfvars
# app_url is required; the other values have defaults in variables.tf that work
# for a first apply.
#
# Keep every setting on one line, objects and lists included. This file is
# stored as the TFVARS secret for deploys, and the runner hides each of its
# lines wherever that line appears in a log: a line that is only "}" or "]"
# would hide that character everywhere (infra/README.md, TFVARS).

region = "ca-west-1"

# Leave at 0 for the first apply. After CI has pushed an image and the app
# secrets have values, set the tag and scale to 1.
image_tag            = "not-built-yet"
api_desired_count    = 0
worker_desired_count = 0

# Dev is deployed and sends real email, so app_url is the dev web app's public
# https origin (its Vercel deployment), never localhost. localhost:3000 stays in
# the lists so a web app on a laptop can use the dev API.
app_url      = "https://dev.example.com"
cors_origins = ["https://dev.example.com", "http://localhost:3000"]
# The outpost:// entries are the mobile app's (apps/mobile/src/lib/cognito.ts).
cognito_callback_urls = ["https://dev.example.com/auth/callback", "http://localhost:3000/auth/callback", "outpost://auth/callback"]
cognito_logout_urls   = ["https://dev.example.com/", "http://localhost:3000/", "outpost://auth/signed-out"]

# Always needed: web and mobile sign-in both go through the Cognito hosted
# domain, and the web app's COGNITO_DOMAIN comes from it. Must be unique in the region.
cognito_domain_prefix = "outpost-dev-<something-unique>"

# After an SES identity is verified (enables email one-time codes). A user
# pool in ca-west-1 sends through an identity in ca-central-1, not ca-west-1,
# and that identity needs a sending authorization policy for
# cognito-idp.ca-west-1.amazonaws.com (infra/modules/cognito/README.md). The
# worker's own email (email_from below) is sent from ca-west-1, so the same
# sender is verified in both Regions.
# cognito_ses_email = { identity_arn = "arn:aws:ses:ca-central-1:<account-id>:identity/example.com", from_address = "Outpost <no-reply@example.com>" }

# After a Google OAuth client exists and its secret is stored in Secrets
# Manager as plain text:
# google_identity_provider = { client_id = "<client-id>.apps.googleusercontent.com", client_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/dev/idp/google-client-secret-XXXXXX" }

# After an Apple developer account exists and the .p8 key is stored in
# Secrets Manager as plain text:
# apple_identity_provider = { services_id = "com.example.outpost.signin", team_id = "<team-id>", key_id = "<key-id>", private_key_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/dev/idp/apple-private-key-XXXXXX" }

# certificate_arn = "arn:aws:acm:ca-west-1:<account-id>:certificate/<id>"
# api_domain_name = "api-dev.example.com" # with certificate_arn
# enable_waf      = true                  # off by default in dev

# Own database role with IAM auth (ADR 0022). Keep "master" until the deployed
# API supports DB_AUTH=iam and a migrate run has created the role.
db_auth = "master"

# Paid events through Stripe test mode (ADR 0030), in three applies: "created"
# makes the two empty secrets (outpost/dev/app/stripe-secret-key and
# stripe-webhook-secret); put the values in; then "stripe". Never "stripe"
# before both values exist. Stripe needs a public https address for the
# webhook, so set certificate_arn and api_domain_name first.
payments = "off"

# Optional, once payments is "stripe": the signing secret of the second Stripe
# endpoint, for events of hosts' payout accounts, in three applies ("created"
# makes the empty secret outpost/dev/app/stripe-connect-webhook-secret; put
# the value in; then "on"). Without it a host presses "Check again" after
# payout set-up.
stripe_connect_webhook = "off"

# Fee and payout settings. Leave a value out to keep the app's default. The
# app's fee, 1000 (10%), is a placeholder until the fee is decided. Keep it on
# one line (infra/README.md, TFVARS).
# payment_settings = { service_fee_bps = 1000 }

# Venue search through Google Places, in three applies: "created" makes the
# empty secret outpost/dev/app/google-maps-api-key; put the key in; then
# "google". Until then the API searches only venues already in its database,
# and a deploy seeds none, so a host finds no venue.
places = "off"

# Self-hosted map tiles; then run scripts/maps/publish-calgary-tiles.sh.
enable_map_tiles = false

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
# integration URL as a secret under outpost/dev/oncall/ and name it here.
# oncall_endpoint_secret_arn = "arn:aws:secretsmanager:ca-west-1:<account-id>:secret:outpost/dev/oncall/endpoint-AbCdEf"
