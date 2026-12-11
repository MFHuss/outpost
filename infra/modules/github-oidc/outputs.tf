output "oidc_provider_arn" {
  description = "GitHub OIDC provider ARN."
  value       = local.provider_arn
}

output "plan_role_arn" {
  description = "Role for terraform plan in CI (AWS_PLAN_ROLE_ARN repository variable). null where there is no plan role."
  value       = var.create_plan_role ? aws_iam_role.plan[0].arn : null
}

output "apply_role_arn" {
  description = "Role for terraform apply in CI. Store as AWS_APPLY_ROLE_ARN on the matching GitHub environment."
  value       = aws_iam_role.apply.arn
}

output "permissions_boundary_arn" {
  description = "Boundary every role in the environment must carry."
  value       = aws_iam_policy.boundary.arn
}
