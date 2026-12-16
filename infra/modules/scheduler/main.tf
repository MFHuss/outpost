# EventBridge Scheduler group and the role schedules use to deliver messages
# to SQS (ADR 0006). The worker creates one-off schedules per event (hold
# window, go/no-go, reminder, payout) in this group at runtime; Terraform only
# owns the group and the role.

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}
data "aws_partition" "current" {}

locals {
  # Schedule ARNs: for the worker's IAM resource only, never the trust policy.
  schedule_arn_pattern = "arn:${data.aws_partition.current.partition}:scheduler:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:schedule/${var.name}/*"
}

resource "aws_scheduler_schedule_group" "this" {
  name = var.name
}

# Written with jsonencode rather than a policy document so the offline test
# can read the condition. aws:SourceArn must be the schedule GROUP ARN
# (schedule-group/<name>): Scheduler does not present the schedule ARN, so a
# schedule/<name>/* pattern never matches and the role cannot be assumed. AWS
# also says not to scope it to a schedule or a name prefix. See "Confused
# deputy prevention" in the EventBridge Scheduler user guide:
# https://docs.aws.amazon.com/scheduler/latest/UserGuide/cross-service-confused-deputy-prevention.html
locals {
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
      # Only schedules in this account and this group may use the role.
      Condition = {
        StringEquals = {
          "aws:SourceAccount" = data.aws_caller_identity.current.account_id
          "aws:SourceArn"     = aws_scheduler_schedule_group.this.arn
        }
      }
    }]
  })
}

resource "aws_iam_role" "this" {
  name                 = "${var.name}-scheduler"
  permissions_boundary = var.permissions_boundary_arn
  assume_role_policy   = local.assume_role_policy
}

data "aws_iam_policy_document" "send" {
  statement {
    actions   = ["sqs:SendMessage"]
    resources = var.target_queue_arns
  }
}

resource "aws_iam_role_policy" "send" {
  name   = "send-to-queues"
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.send.json
}
