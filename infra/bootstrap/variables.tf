variable "environment" {
  description = "Environment this AWS account hosts (dev, staging or prod). Also the GitHub environment allowed to assume the apply role."
  type        = string

  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be dev, staging or prod."
  }
}

variable "region" {
  description = "Region for the state bucket. Use the same region as the environment."
  type        = string
  default     = "ca-west-1"
}

variable "github_owner" {
  description = "GitHub user or organization that owns the repository."
  type        = string
}

variable "github_repo" {
  description = "GitHub repository name (without the owner)."
  type        = string
}

variable "state_bucket_name" {
  description = "Override the state bucket name. null uses outpost-tfstate-<account id>-<region>."
  type        = string
  default     = null
}

variable "state_version_retention_days" {
  description = "Days to keep old state versions (the 20 most recent are always kept)."
  type        = number
  default     = 90
}

variable "create_oidc_provider" {
  description = "Create the GitHub OIDC provider. Set false if the account already has one."
  type        = bool
  default     = true
}

variable "existing_oidc_provider_arn" {
  description = "Existing GitHub OIDC provider ARN when create_oidc_provider is false."
  type        = string
  default     = null
}

variable "enable_account_security" {
  description = "Create the CloudTrail trail and GuardDuty detector. Set false only if the AWS Organization already provides them."
  type        = bool
  default     = true
}

variable "security_alert_email" {
  description = "Email for GuardDuty findings. null for none."
  type        = string
  default     = null
}

variable "security_oncall_endpoint_secret_arn" {
  description = "Secrets Manager secret holding an HTTPS URL that pages the on-call person for GuardDuty findings and control changes (ADR 0043). null for email only."
  type        = string
  default     = null
}

variable "trail_object_lock_mode" {
  description = "Object Lock mode for the CloudTrail log bucket (ADR 0042): GOVERNANCE, COMPLIANCE or null."
  type        = string
  default     = "GOVERNANCE"
}

variable "restore_drill_role" {
  description = "Create the role the restore drill workflow assumes (ADR 0042, .github/workflows/restore-drill.yml)."
  type        = bool
  default     = true
}

variable "evidence_role" {
  description = "Create the read-only role the evidence workflow assumes (ADR 0044, .github/workflows/evidence.yml)."
  type        = bool
  default     = true
}
