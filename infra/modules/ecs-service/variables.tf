variable "name" {
  description = "Service name, also used for the task family, roles and log group (for example outpost-dev-api)."
  type        = string
}

variable "cluster_arn" {
  description = "ECS cluster ARN."
  type        = string
}

variable "image" {
  description = "Full image reference (repository URL and tag)."
  type        = string
}

variable "container_name" {
  description = "Name of the application container."
  type        = string
  default     = "app"
}

variable "command" {
  description = "Container command. null uses the image's CMD."
  type        = list(string)
  default     = null
}

variable "working_directory" {
  description = "Container working directory. null uses the image's WORKDIR."
  type        = string
  default     = null
}

variable "create_service" {
  description = "Create the ECS service. false creates only the task definition, roles and log group, for one-off tasks such as migrations."
  type        = bool
  default     = true
}

variable "container_port" {
  description = "Port the app listens on. null for services with no inbound traffic (worker)."
  type        = number
  default     = null
}

variable "cpu" {
  description = "Task CPU units (256 = 0.25 vCPU)."
  type        = number
  default     = 256
}

variable "memory" {
  description = "Task memory in MiB."
  type        = number
  default     = 512
}

variable "cpu_architecture" {
  description = "ARM64 (Graviton, cheaper per vCPU, UNVERIFIED) or X86_64. The image must be built for the same architecture."
  type        = string
  default     = "ARM64"

  validation {
    condition     = contains(["ARM64", "X86_64"], var.cpu_architecture)
    error_message = "cpu_architecture must be ARM64 or X86_64."
  }
}

variable "desired_count" {
  description = "Number of tasks. 0 until an image exists in ECR."
  type        = number
  default     = 0
}

variable "capacity_provider" {
  description = "FARGATE or FARGATE_SPOT."
  type        = string
  default     = "FARGATE"

  validation {
    condition     = contains(["FARGATE", "FARGATE_SPOT"], var.capacity_provider)
    error_message = "capacity_provider must be FARGATE or FARGATE_SPOT."
  }
}

variable "environment" {
  description = "Plain (non-secret) environment variables."
  type        = map(string)
  default     = {}
}

variable "secrets" {
  description = "Environment variables injected from Secrets Manager or SSM at task start: name => valueFrom ARN (a JSON key may be selected with the ARN:key:: suffix)."
  type        = map(string)
  default     = {}
}

variable "secret_arns" {
  description = "Base Secrets Manager secret ARNs the execution role may read (the secrets referenced in var.secrets)."
  type        = list(string)
  default     = []
}

variable "ssm_parameter_arns" {
  description = "SSM parameter ARNs the execution role may read (those referenced in var.secrets)."
  type        = list(string)
  default     = []
}

variable "task_role_policies" {
  description = "Inline IAM policy documents (JSON) for the task role, keyed by a static policy name."
  type        = map(string)
  default     = {}
}

variable "subnet_ids" {
  description = "Subnets for the tasks."
  type        = list(string)
}

variable "security_group_ids" {
  description = "Security groups for the tasks."
  type        = list(string)
}

variable "assign_public_ip" {
  description = "Give tasks a public IP. Required in public subnets without a NAT gateway so tasks can reach ECR, Secrets Manager and external APIs."
  type        = bool
  default     = true
}

variable "load_balancer" {
  description = "Optional ALB attachment. null for services with no inbound traffic."
  type = object({
    target_group_arn = string
  })
  default = null
}

variable "health_check_grace_period_seconds" {
  description = "Grace period before ALB health checks count, when a load balancer is attached."
  type        = number
  default     = 60
}

variable "deployment_minimum_healthy_percent" {
  description = "Minimum healthy percent during deployments. 100 keeps the old task until the new one is healthy."
  type        = number
  default     = 100
}

variable "enable_execute_command" {
  description = "Allow ECS Exec into running tasks (debugging)."
  type        = bool
  default     = false
}

variable "enable_otel_sidecar" {
  description = "Add the AWS Distro for OpenTelemetry collector as a sidecar."
  type        = bool
  default     = false
}

variable "otel_collector_image" {
  description = "ADOT collector image. Pin a specific version tag before relying on it."
  type        = string
  default     = "public.ecr.aws/aws-observability/aws-otel-collector:latest"
}

variable "readonly_root_filesystem" {
  description = "Mount the container root filesystem read-only."
  type        = bool
  default     = false
}

variable "stop_timeout_seconds" {
  description = "Seconds between SIGTERM and SIGKILL, so the worker can finish or release in-flight messages."
  type        = number
  default     = 30
}

variable "log_retention_days" {
  description = "CloudWatch log retention."
  type        = number
  default     = 30
}

variable "permissions_boundary_arn" {
  description = "Permissions boundary for the roles this module creates. Required in AWS: the CI apply role cannot create a role without it (ADR 0025)."
  type        = string
  default     = null
}
