output "service_name" {
  description = "ECS service name (null when create_service is false)."
  value       = var.create_service ? aws_ecs_service.this[0].name : null
}

output "task_definition_family" {
  description = "Task definition family (use with aws ecs run-task to get the latest revision)."
  value       = aws_ecs_task_definition.this.family
}

output "task_definition_arn" {
  description = "Current task definition ARN."
  value       = aws_ecs_task_definition.this.arn
}

output "task_role_arn" {
  description = "Task role ARN (the app's identity)."
  value       = aws_iam_role.task.arn
}

output "task_role_name" {
  description = "Task role name."
  value       = aws_iam_role.task.name
}

output "execution_role_arn" {
  description = "Execution role ARN."
  value       = aws_iam_role.execution.arn
}

output "log_group_name" {
  description = "CloudWatch log group."
  value       = aws_cloudwatch_log_group.this.name
}

output "container_name" {
  description = "Name of the application container (for run-task overrides)."
  value       = var.container_name
}

output "role_permissions_boundaries" {
  description = "Boundary on the execution and task roles."
  value       = [aws_iam_role.execution.permissions_boundary, aws_iam_role.task.permissions_boundary]
}
