output "queue_urls" {
  description = "Main queue URLs keyed by workload."
  value       = { for k, q in aws_sqs_queue.this : k => q.url }
}

output "queue_arns" {
  description = "Main queue ARNs keyed by workload."
  value       = { for k, q in aws_sqs_queue.this : k => q.arn }
}

output "dlq_urls" {
  description = "Dead-letter queue URLs keyed by workload."
  value       = { for k, q in aws_sqs_queue.dlq : k => q.url }
}

output "dlq_arns" {
  description = "Dead-letter queue ARNs keyed by workload."
  value       = { for k, q in aws_sqs_queue.dlq : k => q.arn }
}
