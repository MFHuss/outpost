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
# Secrets Manager instead of TFVARS (settings, not credentials). It still ends up in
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

# ---------------------------------------------------------------------------
# Payments (ADR 0032 and the payout recovery work)
# ---------------------------------------------------------------------------

# Payment failures a person must act on. Each one is a fixed pino message
# ("msg") logged at error level by apps/api/src/payments; the filters match the
# message exactly, so renaming one in the app breaks its alarm (the offline
# test checks every message still appears in the app source). These also count
# towards the generic error alarms above; their own alarm says which runbook
# section to open (docs/operations/payments-alarms.md). Any single line alarms.
locals {
  payment_alarms = {
    reconciliation-mismatch = {
      message     = "payments_reconciliation_mismatch"
      description = "The nightly reconciliation found the ledger and the provider's balance disagree (ADR 0032)."
    }
    reconciliation-failed = {
      message     = "payments_reconciliation_failed"
      description = "The nightly reconciliation could not run (provider or database error), so nothing was checked."
    }
    captured-without-spot = {
      message     = "payment_captured_without_spot"
      description = "A payment was captured for someone who no longer holds a spot."
    }
    dispute = {
      message     = "payment_dispute"
      description = "A cardholder's dispute was opened, took money from the platform's balance, or was decided. The app does nothing about it by itself, and there is a deadline to respond."
    }
    hold-retry-given-up = {
      message     = "payment_hold_retry_given_up"
      description = "A hold the provider never answered was tried for 12 hours; the person loses the spot at go/no-go."
    }
    request-invalid = {
      message     = "payment_request_invalid"
      description = "The provider refused to place a hold as an invalid request (our side, not the card); nobody was told to fix their card."
    }
    check-overdue = {
      message     = "payment_check_overdue"
      description = "A payment check is still open a day after its lookup was due; the person was told we're still checking."
    }
    refund-retry-given-up = {
      message     = "payment_refund_retry_given_up"
      description = "A refund the provider never answered was tried for 12 hours and is still pending."
    }
    transfer-refused = {
      message     = "payout_transfer_refused"
      description = "The provider refused a payout transfer to a host."
    }
    reversal-refused = {
      message     = "payout_reversal_refused"
      description = "The provider refused to reverse a payout transfer; the debt went back to netting."
    }
    final-payout-blocked = {
      message     = "payout_final_blocked"
      description = "A final payout gave up waiting for the early transfer to settle."
    }
    transfer-found-late = {
      message     = "payout_transfer_found_late"
      description = "A payout transfer recorded as never sent was found at the provider a day later and has now been recorded."
    }
    transfer-sweep-failed = {
      message     = "payout_transfer_sweep_failed"
      description = "The transfer sweeper failed to settle a payout whose outcome was unknown."
    }
    refund-refused = {
      message     = "Refund refused by the provider"
      description = "The provider refused a refund."
    }
    refund-failed = {
      message     = "Refund failed"
      description = "The provider reported a refund as failed or cancelled."
    }
    refund-returned = {
      message     = "payment_refund_returned"
      description = "A refund reported as succeeded was returned by the bank; the person is owed it again."
    }
    refund-succeeded-after-failure = {
      message     = "payment_refund_succeeded_after_failure"
      description = "A refund recorded as failed later succeeded at the provider; it may have been paid twice."
    }
    refund-late-unchecked = {
      message     = "payment_refund_late_unchecked"
      description = "A refund reported as succeeded after it failed could not be read back from the provider after every try."
    }
    payout-withheld = {
      message     = "payout_withheld_for_refunds"
      description = "A final payout held back money for refunds that are still owed."
    }
    cancel-given-up = {
      message     = "payment_cancel_given_up"
      description = "Cancelling a payment at the provider was refused too many times, so the app stopped trying."
    }
    card-detach-given-up = {
      message     = "payment_card_detach_given_up"
      description = "The saved card of a deleted account could not be detached at the provider; it is still attached there."
    }
  }

  # The payments code runs in both containers (webhooks in the API, jobs in
  # the worker), so each message is matched in both log groups. Both filters
  # publish to the same metric.
  payment_alarm_filters = {
    for pair in setproduct(keys(local.payment_alarms), keys(local.app_log_groups)) :
    "${pair[0]}-${pair[1]}" => { alarm = pair[0], log_group = local.app_log_groups[pair[1]] }
  }
}

resource "aws_cloudwatch_log_metric_filter" "payments" {
  for_each = local.payment_alarm_filters

  name           = "${local.name}-payments-${each.key}"
  log_group_name = each.value.log_group
  pattern        = "{ ($.level >= 50) && ($.msg = \"${local.payment_alarms[each.value.alarm].message}\") }"

  metric_transformation {
    name          = "payments-${each.value.alarm}"
    namespace     = local.metrics_ns
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "payments" {
  for_each = local.payment_alarms

  alarm_name        = "${local.name}-payments-${each.key}"
  alarm_description = "${each.value.description} Log message: ${each.value.message}. Runbook: docs/operations/payments-alarms.md#${each.key}."
  namespace         = local.metrics_ns
  metric_name       = "payments-${each.key}"

  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alarm_actions
  ok_actions    = local.alarm_actions

  depends_on = [aws_cloudwatch_log_metric_filter.payments]
}
