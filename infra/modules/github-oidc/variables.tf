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

variable "state_kms_key_arn" {
  description = "ARN of the KMS key that encrypts the state bucket."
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

variable "create_plan_role" {
  description = "Create the read-only plan role. Only dev needs it: pull requests plan against dev, and the role can read state."
  type        = bool
  default     = false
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

variable "apply_workflow_file" {
  description = "Workflow file (under .github/workflows) allowed to assume the apply role, from main only."
  type        = string
  default     = "deploy.yml"
}

variable "plan_workflow_file" {
  description = "Workflow file allowed to assume the plan role."
  type        = string
  default     = "terraform.yml"
}

variable "apply_role_extra_policy_arns" {
  description = "Extra managed policies for the apply role, on top of the scoped ones. Leave empty; for emergencies only."
  type        = list(string)
  default     = []
}

variable "plan_readable_secret_arns" {
  description = "Secret ARNs (wildcards allowed) the plan role may read, for data sources that read secret values during plan."
  type        = list(string)
  default     = []
}

variable "create_restore_drill_role" {
  description = "Create the role the restore drill workflow assumes (ADR 0042)."
  type        = bool
  default     = false
}

variable "restore_drill_role_name" {
  description = "Name of the restore drill role."
  type        = string
  default     = "github-restore-drill"
}

variable "restore_drill_workflow_file" {
  description = "Workflow file allowed to assume the restore drill role, from main only."
  type        = string
  default     = "restore-drill.yml"
}

variable "create_evidence_role" {
  description = "Create the read-only role the evidence workflow assumes (ADR 0044)."
  type        = bool
  default     = false
}

variable "evidence_role_name" {
  description = "Name of the evidence role."
  type        = string
  default     = "github-evidence"
}

variable "evidence_workflow_file" {
  description = "Workflow file allowed to assume the evidence role, from main only."
  type        = string
  default     = "evidence.yml"
}
