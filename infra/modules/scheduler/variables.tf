variable "name" {
  description = "Schedule group name, for example outpost-dev."
  type        = string
}

variable "target_queue_arns" {
  description = "SQS queue ARNs schedules may deliver to (main queues and, if schedules use them as their own DLQ, dead-letter queues)."
  type        = list(string)
}

variable "permissions_boundary_arn" {
  description = "Permissions boundary for the roles this module creates. Required in AWS: the CI apply role cannot create a role without it (ADR 0025)."
  type        = string
  default     = null
}
