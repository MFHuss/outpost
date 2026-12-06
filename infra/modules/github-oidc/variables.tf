variable "github_owner" {
  description = "GitHub user or organization that owns the repository."
  type        = string
}

variable "github_repo" {
  description = "Repository name (without the owner)."
  type        = string
}

variable "apply_environment" {
  description = "GitHub environment whose jobs may assume the apply role (dev, staging or prod)."
  type        = string
}

variable "state_bucket_arn" {
  description = "ARN of the Terraform state bucket."
  type        = string
}

variable "create_oidc_provider" {
  description = "Create the GitHub OIDC provider. Set false if the account already has one (only one per URL is allowed)."
  type        = bool
  default     = true
}

variable "existing_oidc_provider_arn" {
  description = "ARN of an existing GitHub OIDC provider, used when create_oidc_provider is false."
  type        = string
  default     = null
}

variable "plan_role_name" {
  description = "Name of the plan role."
  type        = string
  default     = "github-terraform-plan"
}

variable "apply_role_name" {
  description = "Name of the apply role."
  type        = string
  default     = "github-terraform-apply"
}

variable "apply_role_policy_arns" {
  description = "Managed policies for the apply role. AdministratorAccess by default because Terraform creates IAM roles, networking and more; the guard policy stops it touching the bootstrap resources."
  type        = list(string)
  default     = ["arn:aws:iam::aws:policy/AdministratorAccess"]
}

variable "plan_readable_secret_arns" {
  description = "Secret ARNs (wildcards allowed) the plan role may read, for data sources that read secret values during plan."
  type        = list(string)
  default     = []
}
