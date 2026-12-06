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
  description = "Set as the repository variable AWS_PLAN_ROLE_ARN (per environment if accounts differ)."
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
