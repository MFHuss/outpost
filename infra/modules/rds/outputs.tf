output "address" {
  description = "Hostname of the instance."
  value       = aws_db_instance.this.address
}

output "port" {
  description = "Port."
  value       = aws_db_instance.this.port
}

output "database_name" {
  description = "Initial database name."
  value       = aws_db_instance.this.db_name
}

output "master_username" {
  description = "Master user name."
  value       = aws_db_instance.this.username
}

output "master_user_secret_arn" {
  description = "ARN of the RDS-managed Secrets Manager secret holding the master credentials (JSON with username and password)."
  value       = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "instance_arn" {
  description = "Instance ARN."
  value       = aws_db_instance.this.arn
}

output "instance_identifier" {
  description = "Instance identifier (for snapshots before risky migrations)."
  value       = aws_db_instance.this.identifier
}

output "security_group_id" {
  description = "Database security group ID."
  value       = aws_security_group.this.id
}

output "resource_id" {
  description = "Immutable DbiResourceId (db-XXXX), used in rds-db:connect ARNs."
  value       = aws_db_instance.this.resource_id
}

output "log_retention_days" {
  description = "Retention in days of the exported Postgres log group, or null when it is not exported."
  value       = try(aws_cloudwatch_log_group.postgresql[0].retention_in_days, null)
}
