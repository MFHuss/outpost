# ---------------------------------------------------------------------------
# Identity of the environment
# ---------------------------------------------------------------------------

variable "environment" {
  description = "Environment name. Resources are named outpost-<environment>."
  type        = string

  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be dev, staging or prod."
  }
}

variable "vpc_cidr_block" {
  description = "VPC CIDR block."
  type        = string
  default     = "10.40.0.0/16"
}

# ---------------------------------------------------------------------------
# App image and services
# ---------------------------------------------------------------------------

variable "image_tag" {
  description = "Backend image tag in ECR (CI uses the git SHA)."
  type        = string
}

variable "cpu_architecture" {
  description = "ARM64 or X86_64. Must match how CI builds the image."
  type        = string
  default     = "ARM64"
}

variable "container_working_directory" {
  description = "Working directory inside the backend image."
  type        = string
  default     = "/app/apps/api"
}

variable "api_port" {
  description = "Port the API listens on (PORT)."
  type        = number
  default     = 3001
}

variable "api_command" {
  description = "API container command."
  type        = list(string)
  default     = ["node", "dist/main.js"]
}

variable "worker_command" {
  description = "Worker container command (SQS consumers and the outbox relay)."
  type        = list(string)
  default     = ["node", "dist/worker.js"]
}

variable "migrate_command" {
  description = "Migration task command, run in the -migrate image (apps/api/Dockerfile, target migrate), which carries the Prisma CLI under /opt/migrate. Applies the migrations, then runs ensure-app-role.sql so the app's database role exists and holds the right privileges. The Prisma config builds the database URL from the DB_* variables."
  type        = list(string)
  default = [
    "sh", "-c",
    "set -e; p=/opt/migrate; prisma=\"$p/node_modules/.bin/prisma --config $p/prisma.config.ts\"; $prisma migrate deploy; sed \"s/__APP_DB_USER__/$APP_DB_USER/g\" $p/ensure-app-role.sql | $prisma db execute --stdin",
  ]
}

variable "db_auth" {
  description = "How the API and worker sign in to Postgres. \"master\" (default): the RDS-managed master user and password, injected at task start. \"iam\": RDS IAM database authentication as db_app_username, with no database password in the tasks (ADR 0022). Switch to \"iam\" only once the deployed API image mints IAM tokens (DB_AUTH=iam) and the migrate task has created the role."
  type        = string
  default     = "master"

  validation {
    condition     = contains(["master", "iam"], var.db_auth)
    error_message = "db_auth must be master or iam."
  }
}

variable "db_app_username" {
  description = "Least-privilege Postgres role the API and worker use when db_auth is iam. Created by the migrate task."
  type        = string
  default     = "outpost_app"
}

variable "api_desired_count" {
  description = "API task count. Keep 0 until an image exists in ECR and the app secrets have values."
  type        = number
  default     = 0
}

variable "worker_desired_count" {
  description = "Worker task count. Keep 0 until an image exists in ECR and the app secrets have values."
  type        = number
  default     = 0
}

variable "api_cpu" {
  description = "API task CPU units."
  type        = number
  default     = 256
}

variable "api_memory" {
  description = "API task memory (MiB)."
  type        = number
  default     = 512
}

variable "worker_cpu" {
  description = "Worker task CPU units."
  type        = number
  default     = 256
}

variable "worker_memory" {
  description = "Worker task memory (MiB)."
  type        = number
  default     = 512
}

variable "log_level" {
  description = "LOG_LEVEL for the app."
  type        = string
  default     = "info"
}

variable "log_retention_days" {
  description = "CloudWatch log retention for the app."
  type        = number
  default     = 90

  validation {
    condition     = var.environment == "dev" || var.log_retention_days >= 90
    error_message = "Staging and prod keep application, flow and WAF logs for at least 90 days (ADR 0042)."
  }
}

variable "container_insights" {
  description = "Enable ECS Container Insights (extra cost)."
  type        = bool
  default     = false
}

variable "enable_otel_sidecar" {
  description = "Run the ADOT collector next to the API and worker."
  type        = bool
  default     = false
}

variable "enable_execute_command" {
  description = "Allow ECS Exec into running tasks."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------------------
# Edge
# ---------------------------------------------------------------------------

variable "certificate_arn" {
  description = "ACM certificate for the API domain. Required outside dev. null (dev only) means HTTP only."
  type        = string
  default     = null

  validation {
    condition     = var.environment == "dev" || var.certificate_arn != null
    error_message = "certificate_arn is required in staging and prod: tokens and personal data must not cross plain HTTP."
  }
}

variable "api_domain_name" {
  description = "Domain that points at the load balancer and is covered by certificate_arn, for example api.example.com. Required outside dev."
  type        = string
  default     = null

  validation {
    condition     = var.environment == "dev" || var.api_domain_name != null
    error_message = "api_domain_name is required in staging and prod: the certificate does not cover the load balancer's own host name."
  }
}

variable "enable_waf" {
  description = "Attach AWS WAF (with logging) to the ALB. null: on in staging and prod, off in dev."
  type        = bool
  default     = null
}

variable "waf_rate_limit_per_5_minutes" {
  description = "WAF per-IP request limit per 5 minutes. The web app calls the API from its server, so many visitors can share a few source addresses: raise this if the rule blocks real traffic (see the WAF section of infra/README.md). Must be at least 100; there is no upper limit here beyond what AWS accepts (UNVERIFIED: 2000000000)."
  type        = number
  default     = 2000

  validation {
    condition     = var.waf_rate_limit_per_5_minutes >= 100
    error_message = "waf_rate_limit_per_5_minutes must be at least 100."
  }
}

variable "app_url" {
  description = "Public https origin of the web app (APP_URL), used for links in emails, calendar files and payout onboarding. Required in every environment, dev included: each is deployed, sends real email, and the API refuses to start without a public https APP_URL."
  type        = string
  default     = null

  validation {
    condition     = var.app_url != null
    error_message = "app_url is required: the API refuses to start without APP_URL, so links in emails and payout onboarding never point at localhost by accident."
  }

  # The same rules as APP_URL in apps/api/src/config/env.ts (parseOrigin,
  # isPublicHost), so a value that plans never stops the tasks at start-up.
  # Case-insensitive, like the URL parser.
  validation {
    condition     = var.app_url == null || can(regex("^https://([a-z0-9-]+\\.)*[a-z0-9-]+\\.?(:[0-9]{1,5})?/?$", lower(coalesce(var.app_url, "x"))))
    error_message = "app_url must be an https origin only: a host name and an optional port, at most a trailing slash, with no user name, password, path, query or fragment."
  }

  validation {
    condition     = var.app_url == null || try(tonumber(regex(":([0-9]+)/?$", coalesce(var.app_url, "x"))[0]) <= 65535, true)
    error_message = "app_url has a port above 65535."
  }

  # localhost (also with a trailing dot or under .localhost) and IP addresses,
  # which covers loopback and private ranges. A numeric last label (decimal or
  # 0x hex) is an IPv4 address to the URL parser.
  validation {
    condition     = var.app_url == null || !can(regex("^https://([a-z0-9-]+\\.)*(localhost|0x[0-9a-f]*|[0-9]+)\\.?(:[0-9]+)?/?$", lower(coalesce(var.app_url, "x"))))
    error_message = "app_url must be a public host name, not localhost or an IP address: people get these links in emails."
  }
}

variable "email_from" {
  description = "Verified SES sender for app email (EMAIL_FROM), e.g. hello@example.com. Required once the worker runs (worker_desired_count > 0): the worker refuses to start without it outside a developer machine. The example tfvars carry a placeholder on example.invalid that must be replaced."
  type        = string
  default     = null
  sensitive   = true # a failed validation must not print the address into a public log

  validation {
    condition     = nonsensitive(var.worker_desired_count == 0 || var.email_from != null)
    error_message = "email_from is required when worker_desired_count is above 0: the worker refuses to start without EMAIL_FROM (a verified SES sender)."
  }

  validation {
    condition     = nonsensitive(var.worker_desired_count == 0 || var.email_from == null || !endswith(lower(coalesce(var.email_from, "x")), ".invalid"))
    error_message = "email_from is still the example placeholder (example.invalid): set the verified SES sender before the worker runs."
  }
}

variable "ops_email" {
  description = "Where the worker sends operator alerts such as new reports (OPS_EMAIL). Sent through SES from email_from, so it needs email_from too. null leaves it unset."
  type        = string
  default     = null
  sensitive   = true
}

variable "cors_origins" {
  description = "Web origins allowed by the API (CORS_ORIGINS) and for media uploads."
  type        = list(string)

  validation {
    condition     = length(var.cors_origins) > 0
    error_message = "At least one CORS origin is required."
  }

  validation {
    condition     = var.environment == "dev" || alltrue([for o in var.cors_origins : can(regex("^https://[^*]+$", o))])
    error_message = "Outside dev every CORS origin must be an https origin without wildcards."
  }
}

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_multi_az" {
  description = "Run a standby database in a second AZ."
  type        = bool
  default     = false
}

variable "db_backup_retention_days" {
  description = "Automated backup and point-in-time recovery window, in days. At least 14 outside dev (ADR 0042)."
  type        = number
  default     = 14

  validation {
    condition     = var.environment == "dev" || var.db_backup_retention_days >= 14
    error_message = "Staging and prod keep at least 14 days of point-in-time recovery (ADR 0042)."
  }
}

variable "db_skip_final_snapshot" {
  description = "Skip the final snapshot when the database is destroyed."
  type        = bool
  default     = false
}

variable "db_performance_insights_enabled" {
  description = "Enable RDS Performance Insights."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------

variable "cognito_domain_prefix" {
  description = "Cognito hosted domain prefix (unique per region). null skips the domain."
  type        = string
  default     = null
}

variable "cognito_callback_urls" {
  description = "OAuth redirect URLs for the web client. Outside dev, no plain http (a mobile app scheme is fine)."
  type        = list(string)

  validation {
    condition     = var.environment == "dev" || alltrue([for u in var.cognito_callback_urls : !startswith(lower(u), "http://")])
    error_message = "Callback URLs must not use plain http outside dev."
  }
}

variable "cognito_logout_urls" {
  description = "Sign-out redirect URLs. Outside dev, no plain http."
  type        = list(string)
  default     = []

  validation {
    condition     = var.environment == "dev" || alltrue([for u in var.cognito_logout_urls : !startswith(lower(u), "http://")])
    error_message = "Sign-out URLs must not use plain http outside dev."
  }
}

variable "cognito_ses_email" {
  description = "Verified SES identity for Cognito email (enables EMAIL_OTP). null uses Cognito's built-in sender."
  type = object({
    identity_arn     = string
    from_address     = string
    reply_to_address = optional(string)
  })
  default   = null
  sensitive = true # holds email addresses, like email_from, ops_email and alert_email
}

variable "google_identity_provider" {
  description = "Google sign-in. null until a Google OAuth client exists."
  type = object({
    client_id         = string
    client_secret_arn = string
  })
  default = null
}

variable "apple_identity_provider" {
  description = "Sign in with Apple. null until an Apple developer account exists."
  type = object({
    services_id            = string
    team_id                = string
    key_id                 = string
    private_key_secret_arn = string
  })
  default = null
}

# ---------------------------------------------------------------------------
# Async
# ---------------------------------------------------------------------------

variable "standard_queues" {
  description = "Standard SQS queues (env var SQS_QUEUE_URL_<NAME>)."
  type        = list(string)
  default     = ["identity", "notifications", "platform", "vendors"]
}

variable "fifo_queues" {
  description = "FIFO SQS queues (env var SQS_QUEUE_URL_<NAME>)."
  type        = list(string)
  default     = ["payments"]
}

# ---------------------------------------------------------------------------
# Media
# ---------------------------------------------------------------------------

variable "enable_media_cdn" {
  description = "Serve approved media through CloudFront. Without it MEDIA_PUBLIC_BASE_URL is unset and photos cannot be shown."
  type        = bool
  default     = true
}

variable "data_export_retention_hours" {
  description = "Turns on personal data export (ADR 0051) and sets how long a copy is kept before the app deletes it, in hours (1 to 720). null, the default, leaves the feature off: no exports bucket, no EXPORTS_BUCKET or DATA_EXPORT_RETENTION_HOURS, and the API answers 503. The owner decides the value (docs/open-questions.md, OQ-5); set it in no environment until they have."
  type        = number
  default     = null

  validation {
    condition     = var.data_export_retention_hours == null || (try(var.data_export_retention_hours >= 1 && var.data_export_retention_hours <= 720 && floor(var.data_export_retention_hours) == var.data_export_retention_hours, false))
    error_message = "data_export_retention_hours must be null (feature off) or a whole number from 1 to 720."
  }
}

variable "data_export_paused" {
  description = "First step of switching data export off safely: keeps the bucket and EXPORTS_BUCKET but leaves out DATA_EXPORT_RETENTION_HOURS, so the API refuses new requests and downloads and builds stop, while the app can still delete files. Then empty the bucket (docs/operations/data-export.md) before setting data_export_retention_hours to null."
  type        = bool
  default     = false
}

variable "enable_map_tiles" {
  description = "Create the S3 + CloudFront map tiles host and publish its style URL (output map_style_url, NEXT_PUBLIC_MAP_STYLE_URL). Turn it on, then run scripts/maps/publish-calgary-tiles.sh to fill the bucket."
  type        = bool
  default     = false
}

variable "map_tiles_cors_origins" {
  description = "Web origins allowed to fetch tiles. The default allows any origin (the data is public map data); list the web origins to tighten it."
  type        = list(string)
  default     = ["*"]
}

variable "media_moderation" {
  description = "Image moderation provider (MEDIA_MODERATION). Only rekognition is valid in AWS; the app refuses none outside a developer machine."
  type        = string
  default     = "rekognition"

  validation {
    condition     = contains(["rekognition"], var.media_moderation)
    error_message = "media_moderation must be rekognition (none is only allowed on a developer machine)."
  }
}

# The same list as MODERATION_REGIONS in apps/api/src/config/env.ts.
variable "media_moderation_region" {
  description = "US region that checks photos with Rekognition (MEDIA_MODERATION_REGION, ADR 0063). No default on purpose: it sends photos out of Canada, so every environment names it."
  type        = string
  nullable    = false

  validation {
    condition     = contains(["us-east-1", "us-east-2", "us-west-1", "us-west-2"], var.media_moderation_region)
    error_message = "media_moderation_region must be a US region that offers DetectModerationLabels. No Canadian region does (ADR 0063)."
  }
}

# ---------------------------------------------------------------------------
# Field encryption
# ---------------------------------------------------------------------------

variable "field_key_deletion_window_days" {
  description = "Days a scheduled deletion of the field encryption KMS key can be cancelled (7 to 30). Data encrypted with a deleted key is lost."
  type        = number
  default     = 30

  validation {
    condition     = var.field_key_deletion_window_days >= 7 && var.field_key_deletion_window_days <= 30
    error_message = "field_key_deletion_window_days must be between 7 and 30."
  }
}

# ---------------------------------------------------------------------------
# Secrets
# ---------------------------------------------------------------------------

variable "app_secrets" {
  description = "App secrets keyed by the env var name the containers read. Terraform creates each secret as outpost/<env>/app/<kebab-name> with no value; set values out of band. consumers lists which services get it (api, worker)."
  type = map(object({
    description = string
    consumers   = list(string)
  }))
  # For secrets whose value exists before the apply: EXPO_ACCESS_TOKEN (api and
  # worker; required in staging and prod, declared by those two envs),
  # SENTRY_DSN when Sentry is set up. An empty secret stops tasks from
  # starting, so don't declare one here before its value exists. Secrets that
  # are turned on in steps (Stripe, Places, the visitor address) are in
  # feature_secrets below.
  default = {}

  validation {
    condition = alltrue(flatten([
      for s in values(var.app_secrets) : [for c in s.consumers : contains(["api", "worker"], c)]
    ]))
    error_message = "Secret consumers must be api or worker."
  }

  # Declared here as well, one would silently replace the other and skip the
  # created step.
  validation {
    condition = length(setintersection(keys(var.app_secrets), [
      "VISITOR_ADDRESS_SECRET", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "GOOGLE_MAPS_API_KEY",
    ])) == 0
    error_message = "app_secrets must not declare a secret that feature_secrets manages (VISITOR_ADDRESS_SECRET, the STRIPE_ secrets, GOOGLE_MAPS_API_KEY)."
  }
}

variable "feature_secrets" {
  description = <<-EOT
    Features that need a secret someone puts in by hand, each turned on in three applies, because a task does not start while a secret it references is empty:
    off (no secret), created (Terraform makes the empty secret outpost/<env>/app/<name> and no task reads it; put the value in), then the last step (the tasks read it).
    To stop using one, go back to created, not off: off deletes the secret and its value.
    - visitor_address (off, created, on): VISITOR_ADDRESS_SECRET for the api (ADR 0058).
    - payments (off, created, stripe): STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET for the api and the worker, and PAYMENTS_PROVIDER=stripe (ADR 0030). Otherwise PAYMENTS_PROVIDER=none and paid events are off.
    - stripe_connect_webhook (off, created, on): STRIPE_CONNECT_WEBHOOK_SECRET for the api, the signing secret of the Stripe endpoint for events on connected accounts. Optional in the app: without it a host presses "Check again" after payout set-up. The api reads it only while payments is stripe, so payments can go back to created without touching this.
    - places (off, created, google): GOOGLE_MAPS_API_KEY for the api (venue search).
  EOT
  type = object({
    visitor_address        = optional(string, "off")
    payments               = optional(string, "off")
    stripe_connect_webhook = optional(string, "off")
    places                 = optional(string, "off")
  })
  default  = {}
  nullable = false

  validation {
    condition     = contains(["off", "created", "on"], var.feature_secrets.visitor_address)
    error_message = "feature_secrets.visitor_address must be off, created or on."
  }

  validation {
    condition     = contains(["off", "created", "stripe"], var.feature_secrets.payments)
    error_message = "feature_secrets.payments must be off, created or stripe."
  }

  validation {
    condition     = contains(["off", "created", "on"], var.feature_secrets.stripe_connect_webhook)
    error_message = "feature_secrets.stripe_connect_webhook must be off, created or on."
  }

  validation {
    condition     = contains(["off", "created", "google"], var.feature_secrets.places)
    error_message = "feature_secrets.places must be off, created or google."
  }

  # payments = created must always be accepted: it is the emergency stop for
  # payments (docs/operations/rollback.md), and it must not need a second
  # line changed first. So on with created is allowed, and the api then does
  # not read the secret (main.tf). Only on with off, which can do nothing, is
  # refused.
  validation {
    condition     = var.feature_secrets.stripe_connect_webhook != "on" || var.feature_secrets.payments != "off"
    error_message = "feature_secrets.stripe_connect_webhook = on needs payments to be created or stripe: with payments off there is no Stripe set-up for it to belong to."
  }
}

variable "payment_settings" {
  description = "Fee and payout settings for paid events (ADR 0030, ADR 0033), for the API and the worker. A value left out (null) is not set at all, so the app's own default in apps/api/src/config/env.ts applies; the defaults are not repeated here. service_fee_bps: Outpost's fee in basis points (the app's 1000, 10%, is a placeholder until the fee is decided). payout_early_share_bps, payout_early_cap_cents, payout_early_min_events: the early payout to trusted hosts. payout_funds_delay_business_days: business days before captured money can be paid out. payout_dispute_buffer_days: days the rest is held after the event."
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

  # The app refuses to start on a value it cannot read, and the circuit
  # breaker then rolls the release back, so catch the plain mistakes at plan.
  validation {
    condition = alltrue([
      for v in values(var.payment_settings) : v == null ? true : v >= 0 && floor(v) == v
    ])
    error_message = "Every payment_settings value must be a whole number, 0 or more."
  }

  validation {
    condition = alltrue([
      for k in ["service_fee_bps", "payout_early_share_bps"] :
      var.payment_settings[k] == null ? true : var.payment_settings[k] <= 10000
    ])
    error_message = "service_fee_bps and payout_early_share_bps are basis points: 10000 (100%) at most. The app's own limit on the fee is lower."
  }
}

variable "secret_recovery_window_days" {
  description = "Days a deleted secret can be restored (0 deletes immediately; 7 to 30 otherwise)."
  type        = number
  default     = 7
}

# ---------------------------------------------------------------------------
# Safety and alerts
# ---------------------------------------------------------------------------

variable "deletion_protection" {
  description = "Deletion protection on the database, user pool and load balancer."
  type        = bool
  default     = true

  validation {
    condition     = var.environment == "dev" || var.deletion_protection
    error_message = "Deletion protection stays on outside dev (ADR 0042)."
  }
}

variable "force_destroy" {
  description = "Allow destroying the ECR repository and media bucket with contents in them. Only for throwaway environments."
  type        = bool
  default     = false
}

variable "alert_email" {
  description = "Email address subscribed to the alerts topic (needs confirming by email). null for none."
  type        = string
  default     = null
  sensitive   = true
}

variable "oncall_endpoint_secret_arn" {
  description = "Secrets Manager secret (under outpost/<env>/oncall/) whose value is an HTTPS URL that pages the on-call person, subscribed to the alerts topic (ADR 0043). null for email only."
  type        = string
  default     = null
}

variable "alarms" {
  description = "Thresholds for the service alarms in alarms.tf (ADR 0043)."
  type = object({
    alb_5xx_per_5_minutes      = optional(number, 10)
    target_5xx_per_5_minutes   = optional(number, 10)
    app_errors_per_5_minutes   = optional(number, 5)
    db_cpu_percent             = optional(number, 80)
    db_free_storage_bytes      = optional(number, 2147483648)
    db_free_memory_bytes       = optional(number, 67108864)
    target_p95_latency_seconds = optional(number, 2)
  })
  default = {}
}
