# Inputs that differ per deployment or hold account-specific values. Fixed
# per-environment settings live in the locals block in main.tf.

variable "region" {
  description = "AWS region. ca-west-1 (Calgary) is preferred; ca-central-1 is the fallback."
  type        = string
  default     = "ca-west-1"
}

variable "image_tag" {
  description = "Backend image tag in ECR. CI sets it to the git SHA. The placeholder is fine while desired counts are 0."
  type        = string
  default     = "not-built-yet"
}

variable "api_desired_count" {
  description = "API tasks. Keep 0 until an image is pushed and the app secrets have values, then set 1."
  type        = number
  default     = 0
}

variable "worker_desired_count" {
  description = "Worker tasks. Keep 0 until an image is pushed and the app secrets have values, then set 1."
  type        = number
  default     = 0
}

variable "cors_origins" {
  description = "Web origins allowed by the API and for media uploads."
  type        = list(string)
  default     = ["http://localhost:3000"]
}

variable "cognito_callback_urls" {
  description = "OAuth redirect URLs for the app client: the web app's and the mobile app's."
  type        = list(string)
  default     = ["http://localhost:3000/auth/callback", "outpost://auth/callback"]
}

variable "cognito_logout_urls" {
  description = "Sign-out redirect URLs: the web app's and the mobile app's."
  type        = list(string)
  default     = ["http://localhost:3000/", "outpost://auth/signed-out"]
}

variable "cognito_domain_prefix" {
  description = "Cognito hosted domain prefix, unique per region. Set it in every real environment: web and mobile sign-in go through this domain."
  type        = string
  default     = null
}

variable "cognito_ses_email" {
  description = "Verified SES identity for Cognito email. Enables EMAIL_OTP. null until SES is set up."
  type = object({
    identity_arn     = string
    from_address     = string
    reply_to_address = optional(string)
  })
  default = null
}

variable "google_identity_provider" {
  description = "Google sign-in (client ID and the ARN of a secret holding the client secret). null until it exists."
  type = object({
    client_id         = string
    client_secret_arn = string
  })
  default = null
}

variable "apple_identity_provider" {
  description = "Sign in with Apple (services ID, team ID, key ID and the ARN of a secret holding the .p8 key). null until it exists."
  type = object({
    services_id            = string
    team_id                = string
    key_id                 = string
    private_key_secret_arn = string
  })
  default = null
}

variable "certificate_arn" {
  description = "ACM certificate for the API domain. Required outside dev."
  type        = string
  default     = null
}

variable "db_auth" {
  description = "How the API and worker sign in to Postgres: master (RDS-managed master password) or iam (own least-privilege role with IAM tokens, ADR 0022). Switch to iam only after the API image supports DB_AUTH=iam and a migrate run has created the role."
  type        = string
  default     = "master"
}

variable "enable_map_tiles" {
  description = "Create the S3 + CloudFront map tiles host (docs/operations/map-tiles.md)."
  type        = bool
  default     = false
}

variable "data_export_retention_hours" {
  description = "Personal data export (ADR 0051): hours a copy is kept before the app deletes it. null leaves the feature off. The owner decides the value (docs/open-questions.md, OQ-5)."
  type        = number
  default     = null
}

variable "data_export_paused" {
  description = "First step of switching data export off safely: keeps the bucket, drops the retention (docs/operations/data-export.md)."
  type        = bool
  default     = false
}

variable "map_tiles_cors_origins" {
  description = "Web origins allowed to fetch map tiles. The default allows any origin."
  type        = list(string)
  default     = ["*"]
}

variable "enable_waf" {
  description = "Attach AWS WAF to the ALB. null: on in staging and prod, off in dev (availability in ca-west-1 UNVERIFIED)."
  type        = bool
  default     = null
}

variable "waf_rate_limit_per_5_minutes" {
  description = "WAF per-IP request limit per 5 minutes. Raise it if the web app's own server addresses hit it. Must be at least 100."
  type        = number
  default     = 2000
}

variable "alert_email" {
  description = "Email for alarm notifications. null for none."
  type        = string
  default     = null
}

variable "app_url" {
  description = "Public https origin of the dev web app (its Vercel deployment), used for links in emails. Required: dev is deployed and sends real email. Must also be in cors_origins and the Cognito URLs."
  type        = string
  default     = null
}

variable "email_from" {
  description = "Verified SES sender for app email. Required once worker_desired_count is above 0: the worker refuses to start without it."
  type        = string
  default     = null
}

variable "ops_email" {
  description = "Inbox for operator alerts such as new reports (needs email_from). null: alerts are only logged."
  type        = string
  default     = null
}

variable "api_domain_name" {
  description = "Domain of the API, covered by certificate_arn. Required outside dev."
  type        = string
  default     = null
}

variable "oncall_endpoint_secret_arn" {
  description = "Secrets Manager secret (outpost/<env>/oncall/...) holding an HTTPS URL that pages the on-call person (ADR 0043). null for email only."
  type        = string
  default     = null
}

variable "visitor_address_secret" {
  description = "VISITOR_ADDRESS_SECRET (ADR 0058), in three steps: off (no secret; limits count the web server's addresses), created (the empty secret exists, no task reads it; put the value in it and in Vercel), on (the API reads it). Never set on before the value exists: a task does not start while a secret it references is empty. To stop using it, go back to created, not off."
  type        = string
  default     = "off"

  validation {
    condition     = contains(["off", "created", "on"], var.visitor_address_secret)
    error_message = "visitor_address_secret must be off, created or on."
  }
}

variable "payments" {
  description = "Paid events through Stripe (ADR 0030), in three steps like visitor_address_secret: off (PAYMENTS_PROVIDER=none, no secrets), created (the two empty secrets outpost/<env>/app/stripe-secret-key and stripe-webhook-secret exist and no task reads them; put the values in), stripe (the API and worker read them and PAYMENTS_PROVIDER=stripe). Never set stripe before both values exist: a task does not start while a secret it references is empty. To stop taking payments, go back to created, not off."
  type        = string
  default     = "off"

  validation {
    condition     = contains(["off", "created", "stripe"], var.payments)
    error_message = "payments must be off, created or stripe."
  }
}

variable "stripe_connect_webhook" {
  description = "STRIPE_CONNECT_WEBHOOK_SECRET, the signing secret of the Stripe endpoint for events on connected accounts (account.updated), in three steps like visitor_address_secret: off (no secret; a host presses \"Check again\" after payout set-up), created (the empty secret outpost/<env>/app/stripe-connect-webhook-secret exists and no task reads it; put the value in), on (the API reads it, but only while payments is stripe, so payments can go back to created without changing this). Optional. Never set on before the value exists. To stop using it, go back to created, not off."
  type        = string
  default     = "off"

  validation {
    condition     = contains(["off", "created", "on"], var.stripe_connect_webhook)
    error_message = "stripe_connect_webhook must be off, created or on."
  }
}

variable "payment_settings" {
  description = "Fee and payout settings for paid events. Leave a value out to keep the app's default (apps/api/src/config/env.ts): service_fee_bps (the app's 1000, 10%, is a placeholder until the fee is decided), payout_early_share_bps, payout_early_cap_cents, payout_early_min_events, payout_funds_delay_business_days, payout_dispute_buffer_days."
  type = object({
    service_fee_bps                  = optional(number)
    payout_early_share_bps           = optional(number)
    payout_early_cap_cents           = optional(number)
    payout_early_min_events          = optional(number)
    payout_funds_delay_business_days = optional(number)
    payout_dispute_buffer_days       = optional(number)
  })
  default  = {}
  nullable = false
}

variable "places" {
  description = "Venue search through Google Places, in three steps like visitor_address_secret: off (no secret; the API searches only venues already in its database, and a deploy seeds none), created (the empty secret outpost/<env>/app/google-maps-api-key exists and no task reads it; put the key in), google (the API reads it). Never set google before the value exists: a task does not start while a secret it references is empty. To stop using it, go back to created, not off."
  type        = string
  default     = "off"

  validation {
    condition     = contains(["off", "created", "google"], var.places)
    error_message = "places must be off, created or google."
  }
}
