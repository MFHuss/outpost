variable "name" {
  description = "User pool name, for example outpost-dev."
  type        = string
}

variable "deletion_protection" {
  description = "Block deletion of the user pool."
  type        = bool
  default     = true
}

variable "user_pool_tier" {
  description = "Cognito feature tier. Choice-based sign-in (EMAIL_OTP) needs ESSENTIALS or PLUS (UNVERIFIED pricing: free up to a monthly active user threshold)."
  type        = string
  default     = "ESSENTIALS"

  validation {
    condition     = contains(["LITE", "ESSENTIALS", "PLUS"], var.user_pool_tier)
    error_message = "user_pool_tier must be LITE, ESSENTIALS or PLUS."
  }
}

variable "domain_prefix" {
  description = "Prefix for the Cognito hosted domain (<prefix>.auth.<region>.amazoncognito.com). Must be unique in the region. null skips the domain, and then nobody can sign in: web and mobile both use its sign-in pages."
  type        = string
  default     = null
}

variable "callback_urls" {
  description = "Allowed OAuth redirect URLs for the web client (and later the mobile app scheme)."
  type        = list(string)

  validation {
    condition     = length(var.callback_urls) > 0
    error_message = "At least one callback URL is required."
  }
}

variable "logout_urls" {
  description = "Allowed sign-out redirect URLs."
  type        = list(string)
  default     = []
}

variable "ses_email" {
  description = "Send Cognito email through a verified SES identity. Needed for EMAIL_OTP. null uses Cognito's built-in sender (low daily limit, UNVERIFIED) and leaves EMAIL_OTP off."
  type = object({
    identity_arn     = string
    from_address     = string
    reply_to_address = optional(string)
  })
  default   = null
  sensitive = true # holds email addresses; a plan or an error must not print them into a public log
}

variable "google" {
  description = "Google identity provider. null skips it. client_secret_arn is a Secrets Manager secret whose value is the client secret as plain text."
  type = object({
    client_id         = string
    client_secret_arn = string
  })
  default = null
}

variable "apple" {
  description = "Sign in with Apple identity provider. null skips it. private_key_secret_arn is a Secrets Manager secret holding the .p8 key contents as plain text."
  type = object({
    services_id            = string
    team_id                = string
    key_id                 = string
    private_key_secret_arn = string
  })
  default = null
}

variable "refresh_token_validity_days" {
  description = "How long a sign-in lasts without signing in again (ADR 0025)."
  type        = number
  default     = 14
}

variable "threat_protection_mode" {
  description = "Cognito threat protection: OFF, AUDIT or ENFORCED. Anything but OFF moves the pool to the Plus tier, which is billed per active user (UNVERIFIED price)."
  type        = string
  default     = "OFF"

  validation {
    condition     = contains(["OFF", "AUDIT", "ENFORCED"], var.threat_protection_mode)
    error_message = "threat_protection_mode must be OFF, AUDIT or ENFORCED."
  }
}
