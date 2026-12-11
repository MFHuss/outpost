variable "name" {
  description = "Web ACL name, for example outpost-dev-api."
  type        = string
}

variable "resource_arn" {
  description = "ARN of the resource to protect (the ALB)."
  type        = string
}

variable "rate_limit_per_5_minutes" {
  description = "Maximum requests per client IP in any 5-minute window before blocking."
  type        = number
  default     = 2000
}

variable "log_retention_days" {
  description = "CloudWatch retention for WAF logs."
  type        = number
  default     = 30
}
