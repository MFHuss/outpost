output "api_url" {
  description = "Base URL of the API."
  value       = module.outpost.api_url
}

output "ecr_repository_url" {
  description = "Push backend images here."
  value       = module.outpost.ecr_repository_url
}

output "cognito_user_pool_id" {
  description = "Cognito user pool ID."
  value       = module.outpost.cognito_user_pool_id
}

output "cognito_web_client_id" {
  description = "Cognito public web client ID."
  value       = module.outpost.cognito_web_client_id
}

output "cognito_issuer_url" {
  description = "JWT issuer URL."
  value       = module.outpost.cognito_issuer_url
}

output "cognito_hosted_domain" {
  description = "Cognito hosted OAuth domain, or null."
  value       = module.outpost.cognito_hosted_domain
}

output "cognito_email_otp_enabled" {
  description = "Whether EMAIL_OTP sign-in is enabled."
  value       = module.outpost.cognito_email_otp_enabled
}

output "queue_urls" {
  description = "SQS queue URLs keyed by workload."
  value       = module.outpost.queue_urls
}

output "dlq_urls" {
  description = "Dead-letter queue URLs keyed by workload."
  value       = module.outpost.dlq_urls
}

output "cluster_name" {
  description = "ECS cluster name."
  value       = module.outpost.cluster_name
}

output "api_service_name" {
  description = "API service name."
  value       = module.outpost.api_service_name
}

output "worker_service_name" {
  description = "Worker service name."
  value       = module.outpost.worker_service_name
}

output "migrate_run_task_command" {
  description = "Command that runs database migrations once."
  value       = module.outpost.migrate_run_task_command
}

output "migrate_task" {
  description = "Values for running the migrate task once (deploy workflow)."
  value       = module.outpost.migrate_task
}

output "worker_task" {
  description = "Values for running a one-off command on the worker task definition (docs/operations/staff-commands.md)."
  value       = module.outpost.worker_task
}

output "media_bucket_name" {
  description = "Media bucket."
  value       = module.outpost.media_bucket_name
}

output "media_cdn_domain" {
  description = "CloudFront domain for media."
  value       = module.outpost.media_cdn_domain
}

output "map_style_url" {
  description = "URL of the MapLibre style (NEXT_PUBLIC_MAP_STYLE_URL), or null when map tiles are off."
  value       = module.outpost.map_style_url
}

output "map_tiles_bucket_name" {
  description = "Bucket that scripts/maps/publish-calgary-tiles.sh uploads to, or null."
  value       = module.outpost.map_tiles_bucket_name
}

output "map_tiles_distribution_id" {
  description = "CloudFront distribution of the tiles host, or null."
  value       = module.outpost.map_tiles_distribution_id
}

output "media_public_base_url" {
  description = "Base URL of approved media (MEDIA_PUBLIC_BASE_URL)."
  value       = module.outpost.media_public_base_url
}

output "field_key_arn" {
  description = "KMS key for application field encryption."
  value       = module.outpost.field_key_arn
}

output "db_instance_identifier" {
  description = "Database instance (for manual snapshots)."
  value       = module.outpost.db_instance_identifier
}

output "app_secret_names" {
  description = "Secrets to fill in before scaling services up."
  value       = module.outpost.app_secret_names
}

output "config_parameter_path" {
  description = "SSM path with the non-secret config."
  value       = module.outpost.config_parameter_path
}
