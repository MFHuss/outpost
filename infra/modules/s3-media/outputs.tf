output "bucket_name" {
  description = "Media bucket name."
  value       = aws_s3_bucket.this.bucket
}

output "bucket_arn" {
  description = "Media bucket ARN."
  value       = aws_s3_bucket.this.arn
}

output "cdn_domain_name" {
  description = "CloudFront domain name, or null when CloudFront is disabled."
  value       = var.enable_cloudfront ? aws_cloudfront_distribution.this[0].domain_name : null
}

output "cdn_distribution_id" {
  description = "CloudFront distribution ID (for invalidations), or null."
  value       = var.enable_cloudfront ? aws_cloudfront_distribution.this[0].id : null
}

output "public_base_url" {
  description = "Base URL for approved media (https://<cloudfront domain>, no trailing slash; the origin path maps it to the public prefix), or null when CloudFront is disabled."
  value       = var.enable_cloudfront ? "https://${aws_cloudfront_distribution.this[0].domain_name}" : null
}

output "uploads_objects_arn" {
  description = "ARN pattern of the upload objects (for IAM policies)."
  value       = "${aws_s3_bucket.this.arn}/${var.upload_prefix}/*"
}

output "public_objects_arn" {
  description = "ARN pattern of the approved, served objects (for IAM policies)."
  value       = "${aws_s3_bucket.this.arn}/${var.public_prefix}/*"
}

output "recaps_objects_arn" {
  description = "ARN pattern of event recap photos (ADR 0050): private, never served by CloudFront (for IAM policies)."
  value       = "${aws_s3_bucket.this.arn}/${var.recaps_prefix}/*"
}

output "cdn_distribution_arn" {
  description = "CloudFront distribution ARN, or null."
  value       = var.enable_cloudfront ? aws_cloudfront_distribution.this[0].arn : null
}
