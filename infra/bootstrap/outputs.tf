output "state_bucket_name" {
  description = "Terraform state bucket. Put it in each root's backend.hcl."
  value       = aws_s3_bucket.state.bucket
}

output "state_bucket_region" {
  description = "Region of the state bucket."
  value       = data.aws_region.current.region
}

output "backend_hcl" {
  description = "Contents for backend.hcl in this account's roots."
  value       = <<-EOT
    bucket = "${aws_s3_bucket.state.bucket}"
    region = "${data.aws_region.current.region}"
  EOT
}

output "github_plan_role_arn" {
  description = "dev only (null elsewhere): set as the repository variable AWS_PLAN_ROLE_ARN."
  value       = module.github_oidc.plan_role_arn
}

output "github_apply_role_arn" {
  description = "Set as AWS_APPLY_ROLE_ARN on the matching GitHub environment."
  value       = module.github_oidc.apply_role_arn
}

output "github_oidc_provider_arn" {
  description = "GitHub OIDC provider ARN."
  value       = module.github_oidc.oidc_provider_arn
}

output "permissions_boundary_arn" {
  description = "Boundary that every role in the environment carries."
  value       = module.github_oidc.permissions_boundary_arn
}

output "github_restore_drill_role_arn" {
  description = "Role for the restore drill workflow. Store as AWS_RESTORE_DRILL_ROLE_ARN on the matching GitHub environment. null if not created."
  value       = module.github_oidc.restore_drill_role_arn
}

output "github_evidence_role_arn" {
  description = "Read-only role for the evidence workflow. Store as the AWS_EVIDENCE_ROLE_ARN repository variable. null if not created."
  value       = module.github_oidc.evidence_role_arn
}
