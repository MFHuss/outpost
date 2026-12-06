variable "name" {
  description = "Cluster name, for example outpost-dev."
  type        = string
}

variable "container_insights" {
  description = "Enable CloudWatch Container Insights (extra metrics cost)."
  type        = bool
  default     = false
}
