# Account-wide detection: a CloudTrail trail with its own log bucket, GuardDuty,
# and an email alert for GuardDuty findings (ADR 0025). Applied once per account
# by bootstrap, so the CI apply role cannot turn any of it off.
#
# Costs (UNVERIFIED): the first copy of management events is free; the state
# bucket data events are a handful a day; GuardDuty is usage based, a few US
# dollars a month at this size.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  trail_name = "${var.name}-trail"
  trail_arn  = "arn:${data.aws_partition.current.partition}:cloudtrail:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:trail/${local.trail_name}"
  bucket     = "${var.name}-trail-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket" "trail" {
  bucket = local.bucket

  # Object Lock keeps each log file from being deleted or overwritten until
  # its retention ends (ADR 0042). It can only be turned on when the bucket is
  # created (UNVERIFIED: AWS now also allows it on existing versioned buckets,
  # but the provider treats this argument as replace-only).
  object_lock_enabled = var.trail_object_lock_mode != null

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_ownership_controls" "trail" {
  bucket = aws_s3_bucket.trail.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "trail" {
  bucket = aws_s3_bucket.trail.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "trail" {
  bucket = aws_s3_bucket.trail.id

  versioning_configuration {
    status = "Enabled"
  }
}

# GOVERNANCE: a principal with s3:BypassGovernanceRetention can still remove
# a file (the break-glass path, recorded by CloudTrail). COMPLIANCE: nobody can,
# root included, until retention ends. See ADR 0042 for why GOVERNANCE first.
resource "aws_s3_bucket_object_lock_configuration" "trail" {
  count = var.trail_object_lock_mode == null ? 0 : 1

  bucket = aws_s3_bucket.trail.id

  rule {
    default_retention {
      mode = var.trail_object_lock_mode
      days = var.log_retention_days
    }
  }

  depends_on = [aws_s3_bucket_versioning.trail]
}

resource "aws_s3_bucket_server_side_encryption_configuration" "trail" {
  bucket = aws_s3_bucket.trail.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "trail" {
  bucket = aws_s3_bucket.trail.id

  rule {
    id     = "expire"
    status = "Enabled"

    filter {}

    expiration {
      days = var.log_retention_days
    }

    noncurrent_version_expiration {
      noncurrent_days = var.log_retention_days
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.trail]
}

data "aws_iam_policy_document" "trail" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.trail.arn, "${aws_s3_bucket.trail.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }

  statement {
    sid       = "CloudTrailAclCheck"
    actions   = ["s3:GetBucketAcl"]
    resources = [aws_s3_bucket.trail.arn]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }

  statement {
    sid       = "CloudTrailWrite"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.trail.arn}/AWSLogs/${data.aws_caller_identity.current.account_id}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }
  }
}

resource "aws_s3_bucket_policy" "trail" {
  bucket = aws_s3_bucket.trail.id
  policy = data.aws_iam_policy_document.trail.json

  depends_on = [aws_s3_bucket_public_access_block.trail]
}

resource "aws_cloudtrail" "this" {
  name                          = local.trail_name
  s3_bucket_name                = aws_s3_bucket.trail.id
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true

  # Management events, plus every read and write of the Terraform state.
  event_selector {
    read_write_type           = "All"
    include_management_events = true

    data_resource {
      type   = "AWS::S3::Object"
      values = ["${var.state_bucket_arn}/"]
    }
  }

  depends_on = [aws_s3_bucket_policy.trail]
}

# ---------------------------------------------------------------------------
# Account-wide guard rails (ADR 0042)
# ---------------------------------------------------------------------------

# No bucket in the account can be made public by policy or ACL. Media and map
# tiles are served through CloudFront with Origin Access Control, which this
# does not affect.
resource "aws_s3_account_public_access_block" "this" {
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Nothing uses EBS today (Fargate and RDS manage their own storage), so this
# only makes sure anything added later is encrypted at rest.
resource "aws_ebs_encryption_by_default" "this" {
  enabled = true
}

resource "aws_guardduty_detector" "this" {
  enable = true
}

# Not encrypted with the AWS-managed SNS key: EventBridge cannot publish to
# topics that use it (UNVERIFIED). Findings go to the owner's inbox anyway.
resource "aws_sns_topic" "security" {
  name = "${var.name}-security-alerts"
}

resource "aws_sns_topic_subscription" "security_email" {
  count = var.alert_email == null ? 0 : 1

  topic_arn = aws_sns_topic.security.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# On-call paging (ADR 0043). The endpoint URL usually carries an integration
# key, so it is read from Secrets Manager rather than written in tfvars. It
# still ends up in state, which is encrypted and has its reads recorded.
data "aws_secretsmanager_secret_version" "oncall" {
  count = var.oncall_endpoint_secret_arn == null ? 0 : 1

  secret_id = var.oncall_endpoint_secret_arn
}

resource "aws_sns_topic_subscription" "security_oncall" {
  count = var.oncall_endpoint_secret_arn == null ? 0 : 1

  topic_arn              = aws_sns_topic.security.arn
  protocol               = "https"
  endpoint               = data.aws_secretsmanager_secret_version.oncall[0].secret_string
  endpoint_auto_confirms = true
}

data "aws_iam_policy_document" "events_publish" {
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.security.arn]

    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_sns_topic_policy" "security" {
  arn    = aws_sns_topic.security.arn
  policy = data.aws_iam_policy_document.events_publish.json
}

# Medium severity (4) and above.
resource "aws_cloudwatch_event_rule" "findings" {
  name        = "${var.name}-guardduty-findings"
  description = "GuardDuty findings of medium severity or higher"

  event_pattern = jsonencode({
    source      = ["aws.guardduty"]
    detail-type = ["GuardDuty Finding"]
    detail      = { severity = [{ numeric = [">=", 4] }] }
  })
}

resource "aws_cloudwatch_event_target" "findings" {
  rule = aws_cloudwatch_event_rule.findings.name
  arn  = aws_sns_topic.security.arn
}

# ---------------------------------------------------------------------------
# Changes to the controls themselves (ADR 0042)
#
# CloudTrail sends management events to EventBridge in the region where they
# happen. IAM and console sign-in events are global and arrive in us-east-1
# (UNVERIFIED), so the root sign-in rule below only fires for sign-ins that
# CloudTrail records in this region. The event names are from the services' API
# references and are UNVERIFIED against live events. The CI apply role is already denied these
# actions (modules/github-oidc); these rules catch a person doing them.
# ---------------------------------------------------------------------------

locals {
  tamper_events = {
    trail     = { source = "cloudtrail.amazonaws.com", names = ["StopLogging", "DeleteTrail", "UpdateTrail", "PutEventSelectors"] }
    guardduty = { source = "guardduty.amazonaws.com", names = ["DeleteDetector", "UpdateDetector", "DisassociateFromAdministratorAccount"] }
    kms       = { source = "kms.amazonaws.com", names = ["DisableKey", "ScheduleKeyDeletion", "PutKeyPolicy"] }
    s3_guard  = { source = "s3.amazonaws.com", names = ["DeleteAccountPublicAccessBlock", "PutAccountPublicAccessBlock", "PutObjectLockConfiguration"] }
  }
}

resource "aws_cloudwatch_event_rule" "tamper" {
  for_each = local.tamper_events

  name        = "${var.name}-tamper-${replace(each.key, "_", "-")}"
  description = "Someone changed a security control (${each.key})"

  event_pattern = jsonencode({
    detail-type = ["AWS API Call via CloudTrail"]
    detail = {
      eventSource = [each.value.source]
      eventName   = each.value.names
    }
  })
}

resource "aws_cloudwatch_event_target" "tamper" {
  for_each = local.tamper_events

  rule = aws_cloudwatch_event_rule.tamper[each.key].name
  arn  = aws_sns_topic.security.arn
}

resource "aws_cloudwatch_event_rule" "root_sign_in" {
  name        = "${var.name}-root-sign-in"
  description = "The account root user signed in"

  event_pattern = jsonencode({
    detail-type = ["AWS Console Sign In via CloudTrail"]
    detail = {
      userIdentity = { type = ["Root"] }
    }
  })
}

resource "aws_cloudwatch_event_target" "root_sign_in" {
  rule = aws_cloudwatch_event_rule.root_sign_in.name
  arn  = aws_sns_topic.security.arn
}
