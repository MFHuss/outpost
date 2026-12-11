output "group_name" {
  description = "Schedule group name."
  value       = aws_scheduler_schedule_group.this.name
}

output "group_arn" {
  description = "Schedule group ARN."
  value       = aws_scheduler_schedule_group.this.arn
}

output "schedule_arn_pattern" {
  description = "ARN pattern matching every schedule in the group (for IAM policies)."
  value       = local.schedule_arn_pattern
}

output "role_arn" {
  description = "Role that schedules assume to send to SQS. The worker passes it as the target role."
  value       = aws_iam_role.this.arn
}

output "role_permissions_boundary" {
  description = "Boundary on the scheduler role."
  value       = aws_iam_role.this.permissions_boundary
}
