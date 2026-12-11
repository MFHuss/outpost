variable "name" {
  description = "Name for the ALB and related resources (32 characters max for the ALB), for example outpost-dev."
  type        = string

  validation {
    condition     = length(var.name) <= 28
    error_message = "name must be 28 characters or fewer (the target group name adds a suffix and AWS allows 32)."
  }
}

variable "vpc_id" {
  description = "VPC ID."
  type        = string
}

variable "vpc_cidr_block" {
  description = "VPC CIDR, used to limit ALB egress to targets inside the VPC."
  type        = string
}

variable "public_subnet_ids" {
  description = "Public subnets (two AZs or more)."
  type        = list(string)
}

variable "target_port" {
  description = "Port the API container listens on."
  type        = number
}

variable "health_check_path" {
  description = "Target group health check path."
  type        = string
  default     = "/health"
}

variable "certificate_arn" {
  description = "ACM certificate ARN for HTTPS. null creates only an HTTP listener (no domain or certificate exists yet)."
  type        = string
  default     = null
}

variable "domain_name" {
  description = "Host name that points at the ALB and matches the certificate. Used for the url output."
  type        = string
  default     = null
}

variable "ssl_policy" {
  description = "TLS policy for the HTTPS listener."
  type        = string
  default     = "ELBSecurityPolicy-TLS13-1-2-2021-06"
}

variable "idle_timeout_seconds" {
  description = "Connection idle timeout."
  type        = number
  default     = 60
}

variable "deregistration_delay_seconds" {
  description = "Time to drain in-flight requests from a stopping task."
  type        = number
  default     = 30
}

variable "deletion_protection" {
  description = "Block deletion of the load balancer."
  type        = bool
  default     = false
}
