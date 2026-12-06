variable "name_prefix" {
  description = "Queue name prefix, for example outpost-dev."
  type        = string
}

variable "standard_queues" {
  description = "Standard (at-least-once, unordered) queues."
  type        = list(string)
  default     = ["identity", "notifications", "platform", "vendors"]
}

variable "fifo_queues" {
  description = "FIFO queues (ordered per message group). Payments are grouped by event (ADR 0006)."
  type        = list(string)
  default     = ["payments"]
}

variable "visibility_timeout_seconds" {
  description = "How long a received message stays hidden. Must exceed the longest handler run."
  type        = number
  default     = 60
}

variable "message_retention_seconds" {
  description = "Retention on the main queues (default 4 days)."
  type        = number
  default     = 345600
}

variable "dlq_retention_seconds" {
  description = "Retention on the DLQs (default 14 days, the maximum)."
  type        = number
  default     = 1209600
}

variable "max_receive_count" {
  description = "Receives before a message moves to the DLQ."
  type        = number
  default     = 5
}

variable "alarm_actions" {
  description = "SNS topic ARNs notified when a DLQ alarm changes state."
  type        = list(string)
  default     = []
}
