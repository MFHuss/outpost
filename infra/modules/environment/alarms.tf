# Service alarms (ADR 0043). Each one goes to the alerts topic, which emails
# alert_email and, when oncall_endpoint_secret_arn is set, pages the on-call
# person. The DLQ alarms live in modules/queues. Thresholds are starting points
# for a small launch and are meant to be tuned (var.alarms).

locals {
  alarm_actions = [aws_sns_topic.alerts.arn]
  metrics_ns    = "Outpost/${var.environment}"

  # Pino writes "level" as a number; 50 is error and 60 is fatal.
  app_log_groups = {
    api    = module.api.log_group_name
    worker = module.worker.log_group_name
  }
}

# ---------------------------------------------------------------------------
# On-call routing
# ---------------------------------------------------------------------------

# The endpoint URL usually carries an integration key, so it comes from
# Secrets Manager instead of TFVARS (a GitHub variable). It still ends up in
# state, which is KMS encrypted and has its reads recorded by CloudTrail.
data "aws_secretsmanager_secret_version" "oncall" {
  count = var.oncall_endpoint_secret_arn == null ? 0 : 1

  secret_id = var.oncall_endpoint_secret_arn
}

resource "aws_sns_topic_subscription" "alerts_oncall" {
  count = var.oncall_endpoint_secret_arn == null ? 0 : 1

  topic_arn              = aws_sns_topic.alerts.arn
  protocol               = "https"
  endpoint               = data.aws_secretsmanager_secret_version.oncall[0].secret_string
  endpoint_auto_confirms = true
}

# ---------------------------------------------------------------------------
# Load balancer and API
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "alb_5xx" {
  alarm_name        = "${local.name}-alb-5xx"
  alarm_description = "The load balancer itself returned 5xx responses (no healthy target, or a target timed out)."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "HTTPCode_ELB_5XX_Count"
  dimensions        = { LoadBalancer = module.alb.arn_suffix }

  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarms.alb_5xx_per_5_minutes
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name        = "${local.name}-api-5xx"
  alarm_description = "The API returned 5xx responses."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "HTTPCode_Target_5XX_Count"
  dimensions = {
    LoadBalancer = module.alb.arn_suffix
    TargetGroup  = module.alb.target_group_arn_suffix
  }

  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarms.target_5xx_per_5_minutes
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "api_latency" {
  alarm_name        = "${local.name}-api-p95-latency"
  alarm_description = "API p95 response time has been high for 15 minutes."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "TargetResponseTime"
  dimensions = {
    LoadBalancer = module.alb.arn_suffix
    TargetGroup  = module.alb.target_group_arn_suffix
  }

  extended_statistic  = "p95"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarms.target_p95_latency_seconds
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}

# Only while the API is meant to be running: with desired count 0 there are
# no healthy hosts by design.
resource "aws_cloudwatch_metric_alarm" "api_no_healthy_hosts" {
  count = var.api_desired_count > 0 ? 1 : 0

  alarm_name        = "${local.name}-api-no-healthy-hosts"
  alarm_description = "No healthy API task behind the load balancer: the API is down."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "HealthyHostCount"
  dimensions = {
    LoadBalancer = module.alb.arn_suffix
    TargetGroup  = module.alb.target_group_arn_suffix
  }

  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}

# ---------------------------------------------------------------------------
# Application errors (from the JSON logs)
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_log_metric_filter" "app_errors" {
  for_each = local.app_log_groups

  name           = "${local.name}-${each.key}-errors"
  log_group_name = each.value
  pattern        = "{ $.level >= 50 }"

  metric_transformation {
    name          = "${each.key}-errors"
    namespace     = local.metrics_ns
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "app_errors" {
  for_each = local.app_log_groups

  alarm_name        = "${local.name}-${each.key}-errors"
  alarm_description = "The ${each.key} logged errors (pino level 50 or above). Read its log group."
  namespace         = local.metrics_ns
  metric_name       = "${each.key}-errors"

  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarms.app_errors_per_5_minutes
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions

  depends_on = [aws_cloudwatch_log_metric_filter.app_errors]
}

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "db_cpu" {
  alarm_name        = "${local.name}-db-cpu"
  alarm_description = "Database CPU has been high for 15 minutes."
  namespace         = "AWS/RDS"
  metric_name       = "CPUUtilization"
  dimensions        = { DBInstanceIdentifier = module.rds.instance_identifier }

  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = var.alarms.db_cpu_percent
  treat_missing_data  = "missing"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "db_storage" {
  alarm_name        = "${local.name}-db-free-storage"
  alarm_description = "Database free storage is low (storage autoscaling may be at its ceiling)."
  namespace         = "AWS/RDS"
  metric_name       = "FreeStorageSpace"
  dimensions        = { DBInstanceIdentifier = module.rds.instance_identifier }

  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = var.alarms.db_free_storage_bytes
  treat_missing_data  = "missing"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}

resource "aws_cloudwatch_metric_alarm" "db_memory" {
  alarm_name        = "${local.name}-db-free-memory"
  alarm_description = "Database freeable memory has been low for 15 minutes."
  namespace         = "AWS/RDS"
  metric_name       = "FreeableMemory"
  dimensions        = { DBInstanceIdentifier = module.rds.instance_identifier }

  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = var.alarms.db_free_memory_bytes
  treat_missing_data  = "missing"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions
}
