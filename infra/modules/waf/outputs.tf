output "web_acl_arn" {
  description = "Web ACL ARN."
  value       = aws_wafv2_web_acl.this.arn
}

output "rate_limit_per_5_minutes" {
  description = "Per-IP request limit of the rate rule."
  value       = one([for r in aws_wafv2_web_acl.this.rule : one(one(r.statement).rate_based_statement).limit if r.name == "rate-limit-per-ip"])
}
