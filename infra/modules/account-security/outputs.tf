output "trail_arn" {
  description = "CloudTrail trail ARN."
  value       = aws_cloudtrail.this.arn
}

output "security_topic_arn" {
  description = "SNS topic for GuardDuty findings."
  value       = aws_sns_topic.security.arn
}
