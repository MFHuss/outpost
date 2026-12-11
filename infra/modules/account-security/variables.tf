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
  description = "Days to keep CloudTrail logs."
  type        = number
  default     = 365
}
