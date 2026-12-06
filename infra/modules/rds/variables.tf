variable "name" {
  description = "Identifier for the instance and related resources, for example outpost-dev."
  type        = string
}

variable "vpc_id" {
  description = "VPC ID."
  type        = string
}

variable "subnet_ids" {
  description = "Private subnet IDs (at least two AZs)."
  type        = list(string)
}

variable "allowed_security_group_ids" {
  description = "Security groups allowed to connect on 5432, keyed by a static name (for example { api = sg-..., worker = sg-... })."
  type        = map(string)
}

variable "engine_major_version" {
  description = "Postgres major version. RDS picks the current default minor version."
  type        = string
  default     = "17"
}

variable "instance_class" {
  description = "Instance class. db.t4g.micro is about US$15 to 25 a month with 20 GB (UNVERIFIED)."
  type        = string
  default     = "db.t4g.micro"
}

variable "allocated_storage_gb" {
  description = "Initial gp3 storage in GB."
  type        = number
  default     = 20
}

variable "max_allocated_storage_gb" {
  description = "Storage autoscaling ceiling in GB. Set equal to allocated_storage_gb to disable autoscaling."
  type        = number
  default     = 100
}

variable "database_name" {
  description = "Name of the initial database."
  type        = string
  default     = "outpost"
}

variable "master_username" {
  description = "Master user name. The password is generated and stored by RDS in Secrets Manager."
  type        = string
  default     = "outpost_admin"
}

variable "multi_az" {
  description = "Run a standby in a second AZ. Roughly doubles the instance cost."
  type        = bool
  default     = false
}

variable "backup_retention_days" {
  description = "Automated backup retention (also the point-in-time recovery window)."
  type        = number
  default     = 7

  validation {
    condition     = var.backup_retention_days >= 1 && var.backup_retention_days <= 35
    error_message = "backup_retention_days must be between 1 and 35 (0 would disable point-in-time recovery)."
  }
}

variable "deletion_protection" {
  description = "Block deletion of the instance."
  type        = bool
  default     = true
}

variable "skip_final_snapshot" {
  description = "Skip the final snapshot on destroy. Only for throwaway environments."
  type        = bool
  default     = false
}

variable "performance_insights_enabled" {
  description = "Enable Performance Insights (off by default for cost)."
  type        = bool
  default     = false
}

variable "cloudwatch_logs_exports" {
  description = "Log types to export to CloudWatch (postgresql, upgrade)."
  type        = list(string)
  default     = ["postgresql"]
}

variable "log_retention_days" {
  description = "Retention for the exported Postgres log group."
  type        = number
  default     = 30
}

variable "log_min_duration_statement_ms" {
  description = "Log statements slower than this (milliseconds). -1 disables."
  type        = number
  default     = 1000
}

variable "apply_immediately" {
  description = "Apply modifications immediately instead of in the maintenance window."
  type        = bool
  default     = false
}
