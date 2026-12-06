variable "name" {
  description = "Schedule group name, for example outpost-dev."
  type        = string
}

variable "target_queue_arns" {
  description = "SQS queue ARNs schedules may deliver to (main queues and, if schedules use them as their own DLQ, dead-letter queues)."
  type        = list(string)
}
