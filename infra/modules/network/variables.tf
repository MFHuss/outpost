variable "name" {
  description = "Name prefix for network resources, for example outpost-dev."
  type        = string
}

variable "cidr_block" {
  description = "VPC CIDR block. Subnets are /24s carved from it."
  type        = string
  default     = "10.40.0.0/16"

  validation {
    condition     = can(cidrhost(var.cidr_block, 0))
    error_message = "cidr_block must be a valid IPv4 CIDR."
  }
}

variable "az_count" {
  description = "Number of availability zones to use. RDS subnet groups need at least 2."
  type        = number
  default     = 2

  validation {
    condition     = var.az_count >= 2 && var.az_count <= 3
    error_message = "az_count must be 2 or 3."
  }
}

variable "enable_s3_gateway_endpoint" {
  description = "Create the free S3 gateway endpoint."
  type        = bool
  default     = true
}

variable "permissions_boundary_arn" {
  description = "Permissions boundary for the roles this module creates. Required in AWS: the CI apply role cannot create a role without it (ADR 0025)."
  type        = string
  default     = null
}

variable "flow_log_retention_days" {
  description = "CloudWatch retention for VPC Flow Logs."
  type        = number
  default     = 30
}
