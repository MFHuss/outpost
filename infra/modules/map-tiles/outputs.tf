output "bucket_name" {
  description = "Tiles bucket name (the publish script uploads here)."
  value       = aws_s3_bucket.this.bucket
}

output "bucket_arn" {
  description = "Tiles bucket ARN."
  value       = aws_s3_bucket.this.arn
}

output "distribution_id" {
  description = "CloudFront distribution ID (for invalidating the style after a change)."
  value       = aws_cloudfront_distribution.this.id
}

output "base_url" {
  description = "Base URL of the tiles CDN (https://<cloudfront domain>, no trailing slash)."
  value       = "https://${aws_cloudfront_distribution.this.domain_name}"
}

output "style_url" {
  description = "URL of the MapLibre style JSON: the value of NEXT_PUBLIC_MAP_STYLE_URL."
  value       = "https://${aws_cloudfront_distribution.this.domain_name}/${var.style_key}"
}
