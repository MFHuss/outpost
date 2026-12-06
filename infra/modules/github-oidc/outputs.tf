output "oidc_provider_arn" {
  description = "GitHub OIDC provider ARN."
  value       = local.provider_arn
}

output "plan_role_arn" {
  description = "Role for terraform plan in CI. Store as the AWS_PLAN_ROLE_ARN repository variable."
  value       = aws_iam_role.plan.arn
}

output "apply_role_arn" {
  description = "Role for terraform apply in CI. Store as AWS_APPLY_ROLE_ARN on the matching GitHub environment."
  value       = aws_iam_role.apply.arn
}
