output "api_url" {
  description = "Base URL of the API (HTTP until a certificate is attached)."
  value       = module.alb.url
}

output "alb_dns_name" {
  description = "ALB DNS name (target for a Route 53 alias later)."
  value       = module.alb.dns_name
}

output "alb_zone_id" {
  description = "ALB hosted zone ID."
  value       = module.alb.zone_id
}

output "ecr_repository_url" {
  description = "Push backend images here."
  value       = module.ecr.repository_url
}

output "cluster_name" {
  description = "ECS cluster name."
  value       = module.cluster.cluster_name
}

output "api_service_name" {
  description = "API ECS service name."
  value       = module.api.service_name
}

output "worker_service_name" {
  description = "Worker ECS service name."
  value       = module.worker.service_name
}

output "migrate_task_family" {
  description = "Task definition family for database migrations."
  value       = module.migrate.task_definition_family
}

output "migrate_run_task_command" {
  description = "AWS CLI command that runs the migration task once."
  value = join(" ", [
    "aws ecs run-task",
    "--cluster ${module.cluster.cluster_name}",
    "--task-definition ${module.migrate.task_definition_family}",
    "--launch-type FARGATE",
    "--network-configuration 'awsvpcConfiguration={subnets=[${join(",", module.network.public_subnet_ids)}],securityGroups=[${aws_security_group.worker.id}],assignPublicIp=ENABLED}'",
  ])
}

output "migrate_task" {
  description = "Values for running the migrate task definition as a one-off ECS task (used by the deploy workflow and scripts/deploy/run-one-off-task.sh)."
  value = {
    cluster                = module.cluster.cluster_name
    task_definition_family = module.migrate.task_definition_family
    container_name         = module.migrate.container_name
    log_group_name         = module.migrate.log_group_name
    subnet_ids             = module.network.public_subnet_ids
    security_group_ids     = [aws_security_group.worker.id]
    assign_public_ip       = true
  }
}

output "worker_task" {
  description = "The same values for the worker task definition, for a one-off command that needs the worker's whole configuration and secrets (admin:settle-refund, docs/operations/staff-commands.md). Same shape as migrate_task, so scripts/deploy/run-one-off-task.sh takes either."
  value = {
    cluster                = module.cluster.cluster_name
    task_definition_family = module.worker.task_definition_family
    container_name         = module.worker.container_name
    log_group_name         = module.worker.log_group_name
    subnet_ids             = module.network.public_subnet_ids
    security_group_ids     = [aws_security_group.worker.id]
    assign_public_ip       = true
  }
}

output "cognito_user_pool_id" {
  description = "Cognito user pool ID."
  value       = module.cognito.user_pool_id
}

output "cognito_web_client_id" {
  description = "Cognito public web client ID."
  value       = module.cognito.web_client_id
}

output "cognito_issuer_url" {
  description = "JWT issuer URL."
  value       = module.cognito.issuer_url
}

output "cognito_hosted_domain" {
  description = "Cognito hosted OAuth domain, or null."
  value       = module.cognito.hosted_domain
}

output "cognito_email_otp_enabled" {
  description = "Whether EMAIL_OTP sign-in is enabled (needs SES)."
  value       = module.cognito.email_otp_enabled
}

output "queue_urls" {
  description = "SQS queue URLs keyed by workload."
  value       = module.queues.queue_urls
}

output "dlq_urls" {
  description = "Dead-letter queue URLs keyed by workload."
  value       = module.queues.dlq_urls
}

output "scheduler_group_name" {
  description = "EventBridge Scheduler group for one-off schedules."
  value       = module.scheduler.group_name
}

output "media_bucket_name" {
  description = "Media bucket name."
  value       = module.media.bucket_name
}

output "media_cdn_domain" {
  description = "CloudFront domain for media, or null."
  value       = module.media.cdn_domain_name
}

output "media_public_base_url" {
  description = "Base URL of approved media (MEDIA_PUBLIC_BASE_URL), or null without CloudFront."
  value       = module.media.public_base_url
}

output "field_key_arn" {
  description = "KMS key for application field encryption (FIELD_ENCRYPTION_KEY_ID)."
  value       = aws_kms_key.fields.arn
}

output "db_address" {
  description = "Database hostname (private)."
  value       = module.rds.address
}

output "db_instance_identifier" {
  description = "Database instance identifier (for manual snapshots)."
  value       = module.rds.instance_identifier
}

output "db_master_secret_arn" {
  description = "RDS-managed secret with the master credentials."
  value       = module.rds.master_user_secret_arn
}

output "app_secret_names" {
  description = "Secrets Manager secret names to fill in, keyed by env var."
  value       = { for k, s in aws_secretsmanager_secret.app : k => s.name }
}

output "config_parameter_path" {
  description = "SSM Parameter Store path holding the non-secret config."
  value       = "/outpost/${var.environment}/config/"
}

output "alerts_topic_arn" {
  description = "SNS topic for alarms."
  value       = aws_sns_topic.alerts.arn
}

output "exports_bucket_name" {
  description = "Bucket holding copies of people's data, or null while data export is off (data_export_retention_hours unset)."
  value       = var.data_export_retention_hours != null ? module.exports[0].bucket_name : null
}

output "map_style_url" {
  description = "URL of the MapLibre style (NEXT_PUBLIC_MAP_STYLE_URL), or null when map tiles are off."
  value       = var.enable_map_tiles ? module.map_tiles[0].style_url : null
}

output "map_tiles_bucket_name" {
  description = "Bucket that scripts/maps/publish-calgary-tiles.sh uploads to, or null when map tiles are off."
  value       = var.enable_map_tiles ? module.map_tiles[0].bucket_name : null
}

output "map_tiles_distribution_id" {
  description = "CloudFront distribution of the tiles host (for invalidations), or null."
  value       = var.enable_map_tiles ? module.map_tiles[0].distribution_id : null
}
