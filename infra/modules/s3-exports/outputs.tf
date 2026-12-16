output "bucket_name" {
  description = "Exports bucket name (EXPORTS_BUCKET)."
  value       = aws_s3_bucket.this.bucket
}

output "bucket_arn" {
  description = "Exports bucket ARN."
  value       = aws_s3_bucket.this.arn
}

output "objects_arn" {
  description = "ARN pattern of the copies (for IAM policies)."
  value       = "${aws_s3_bucket.this.arn}/${var.prefix}/*"
}

output "expiration_days" {
  description = "Days after which the lifecycle safety net deletes a copy."
  value       = local.expiration_days
}
