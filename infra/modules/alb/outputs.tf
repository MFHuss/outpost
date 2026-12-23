output "arn" {
  description = "ALB ARN (for WAF association)."
  value       = aws_lb.this.arn
}

output "dns_name" {
  description = "ALB DNS name."
  value       = aws_lb.this.dns_name
}

output "zone_id" {
  description = "ALB hosted zone ID (for a Route 53 alias record later)."
  value       = aws_lb.this.zone_id
}

output "url" {
  description = "Base URL of the API through the ALB."
  value       = "${local.https_enabled ? "https" : "http"}://${var.domain_name == null ? aws_lb.this.dns_name : var.domain_name}"
}

output "security_group_id" {
  description = "ALB security group ID (allow it into the API tasks)."
  value       = aws_security_group.this.id
}

output "target_group_arn" {
  description = "API target group ARN. Known to callers only once a listener forwards to the group."
  value       = aws_lb_target_group.api.arn

  # ECS refuses to create a service on a target group that no load balancer
  # uses yet ("The target group ... does not have an associated load
  # balancer"). The group is attached by its listener, and the load balancer
  # takes minutes to create, so without this the API service is created first
  # and the first apply of an environment fails. Whichever listener exists
  # (count picks one) must come first.
  depends_on = [aws_lb_listener.http_forward, aws_lb_listener.https]
}

output "https_enabled" {
  description = "Whether an HTTPS listener exists."
  value       = local.https_enabled
}

output "arn_suffix" {
  description = "ALB ARN suffix, the LoadBalancer dimension of its CloudWatch metrics."
  value       = aws_lb.this.arn_suffix
}

output "target_group_arn_suffix" {
  description = "API target group ARN suffix, the TargetGroup dimension of its CloudWatch metrics."
  value       = aws_lb_target_group.api.arn_suffix
}

output "health_check_path" {
  description = "Path the target group checks (ADR 0055: liveness, no database)."
  value       = one(aws_lb_target_group.api.health_check).path
}
