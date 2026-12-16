variable "name" {
  description = "Name prefix, for example outpost-dev. The bucket is <name>-exports-<account id>."
  type        = string
}

variable "retention_hours" {
  description = "How long the app keeps a copy before it deletes it (DATA_EXPORT_RETENTION_HOURS). Required: the owner decides it (docs/open-questions.md, OQ-5). The lifecycle safety net expires objects a day after this, rounded up to whole days."
  type        = number

  validation {
    condition     = var.retention_hours >= 1 && var.retention_hours <= 720 && floor(var.retention_hours) == var.retention_hours
    error_message = "retention_hours must be a whole number from 1 to 720 (the same limits as the app)."
  }
}

variable "prefix" {
  description = "Key prefix (no slashes) of the copies. The IAM patterns (objects_arn) cover this prefix only; the lifecycle rule covers the whole bucket, which holds nothing else."
  type        = string
  default     = "exports"
}

variable "force_destroy" {
  description = "Allow destroying the bucket while it still holds objects. Keep false outside throwaway environments."
  type        = bool
  default     = false
}
