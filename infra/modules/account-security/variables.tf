variable "name" {
  description = "Name prefix, for example outpost-dev."
  type        = string
}

variable "state_bucket_arn" {
  description = "Terraform state bucket whose object reads and writes are recorded."
  type        = string
}

variable "alert_email" {
  description = "Email for GuardDuty findings (needs confirming by email). null creates the topic with no subscriber."
  type        = string
  default     = null
}

variable "log_retention_days" {
  description = "Days to keep CloudTrail logs, and the Object Lock retention of each log file (ADR 0042)."
  type        = number
  default     = 365

  validation {
    condition     = var.log_retention_days >= 365
    error_message = "Keep CloudTrail logs for at least 365 days (ADR 0042)."
  }
}

variable "trail_object_lock_mode" {
  description = "Object Lock mode for the CloudTrail bucket: GOVERNANCE (default), COMPLIANCE, or null for none. Changing it from null after the bucket exists replaces the bucket."
  type        = string
  default     = "GOVERNANCE"

  validation {
    condition     = var.trail_object_lock_mode == null ? true : contains(["GOVERNANCE", "COMPLIANCE"], var.trail_object_lock_mode)
    error_message = "trail_object_lock_mode must be GOVERNANCE, COMPLIANCE or null."
  }
}

variable "oncall_endpoint_secret_arn" {
  description = "Secrets Manager secret whose value is an HTTPS URL that pages the on-call person (for example a paging tool's SNS integration URL). null sends security alerts by email only."
  type        = string
  default     = null
}
