# The apply role's data policy. See apply-policy.tf.

locals {
  apply_data = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "EnvironmentBuckets"
        Effect   = "Allow"
        Action   = ["s3:*"]
        Resource = ["${local.arn_prefix}:s3:::${local.name}-*", "${local.arn_prefix}:s3:::${local.name}-*/*"]
      },
      {
        Sid    = "Messaging"
        Effect = "Allow"
        Action = ["scheduler:*", "sns:*", "sqs:*"]
        Resource = [
          "${local.arn_prefix}:scheduler:${local.regional}:schedule-group/${local.name}",
          "${local.arn_prefix}:scheduler:${local.regional}:schedule/${local.name}/*",
          "${local.arn_prefix}:sns:${local.regional}:${local.name}-*",
          "${local.arn_prefix}:sqs:${local.regional}:${local.name}-*",
        ]
      },
      # Manage keys, but never encrypt or decrypt with them.
      {
        Sid    = "ManageKeys"
        Effect = "Allow"
        Action = [
          "kms:CancelKeyDeletion",
          "kms:CreateAlias",
          "kms:CreateKey",
          "kms:DeleteAlias",
          "kms:DescribeKey",
          "kms:DisableKeyRotation",
          "kms:EnableKey",
          "kms:EnableKeyRotation",
          "kms:GetKeyPolicy",
          "kms:GetKeyRotationStatus",
          "kms:ListAliases",
          "kms:ListKeyPolicies",
          "kms:ListResourceTags",
          "kms:PutKeyPolicy",
          "kms:ScheduleKeyDeletion",
          "kms:TagResource",
          "kms:UntagResource",
          "kms:UpdateAlias",
          "kms:UpdateKeyDescription",
        ]
        Resource  = "*"
        Condition = local.in_region
      },
      { Sid = "GrantsForAwsServices", Effect = "Allow", Action = ["kms:CreateGrant"], Resource = "*", Condition = { Bool = { "kms:GrantIsForAWSResource" = "true" } } },
      {
        Sid    = "ManageSecrets"
        Effect = "Allow"
        Action = [
          "secretsmanager:CreateSecret",
          "secretsmanager:DeleteSecret",
          "secretsmanager:DescribeSecret",
          "secretsmanager:GetResourcePolicy",
          "secretsmanager:RestoreSecret",
          "secretsmanager:RotateSecret",
          "secretsmanager:TagResource",
          "secretsmanager:UntagResource",
          "secretsmanager:UpdateSecret",
        ]
        Resource = [
          "${local.arn_prefix}:secretsmanager:${local.regional}:secret:outpost/${var.apply_environment}/*",
          "${local.arn_prefix}:secretsmanager:${local.regional}:secret:rds!*",
        ]
      },
      # Terraform reads the identity provider secrets and the on-call endpoint
      # (ADR 0043) through data sources.
      {
        Sid    = "ReadIdpSecrets"
        Effect = "Allow"
        Action = ["secretsmanager:GetSecretValue"]
        Resource = [
          "${local.arn_prefix}:secretsmanager:${local.regional}:secret:outpost/${var.apply_environment}/idp/*",
          "${local.arn_prefix}:secretsmanager:${local.regional}:secret:outpost/${var.apply_environment}/oncall/*",
        ]
      },
      {
        Sid    = "Parameters"
        Effect = "Allow"
        Action = [
          "ssm:AddTagsToResource",
          "ssm:DeleteParameter",
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:ListTagsForResource",
          "ssm:PutParameter",
          "ssm:RemoveTagsFromResource",
        ]
        Resource = "${local.arn_prefix}:ssm:${local.regional}:parameter/outpost/${var.apply_environment}/*"
      },
      {
        Sid    = "LogGroups"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:DeleteLogGroup",
          "logs:DeleteRetentionPolicy",
          "logs:DeleteMetricFilter",
          "logs:GetLogEvents",
          "logs:ListTagsForResource",
          "logs:PutMetricFilter",
          "logs:PutRetentionPolicy",
          "logs:TagResource",
          "logs:UntagResource",
        ]
        Resource = [
          "${local.arn_prefix}:logs:${local.regional}:log-group:/ecs/${local.name}-*",
          "${local.arn_prefix}:logs:${local.regional}:log-group:/aws/rds/instance/${local.name}/*",
          "${local.arn_prefix}:logs:${local.regional}:log-group:/aws/vpc/${local.name}*",
          "${local.arn_prefix}:logs:${local.regional}:log-group:aws-waf-logs-${local.name}*",
        ]
      },
      # These take no resource ARN. Log delivery is how WAF logging is set up
      # (UNVERIFIED).
      {
        Sid    = "AccountWideReadsAndAlarms"
        Effect = "Allow"
        Action = [
          "cloudwatch:DeleteAlarms",
          "cloudwatch:DescribeAlarms",
          "cloudwatch:ListTagsForResource",
          "cloudwatch:PutMetricAlarm",
          "cloudwatch:TagResource",
          "cloudwatch:UntagResource",
          "logs:CreateLogDelivery",
          "logs:DeleteLogDelivery",
          "logs:DescribeLogGroups",
          "logs:DescribeMetricFilters",
          "logs:DescribeResourcePolicies",
          "logs:PutResourcePolicy",
          "scheduler:ListScheduleGroups",
          "sns:GetSubscriptionAttributes",
          "sns:Unsubscribe",
          "sqs:ListQueues",
          "ssm:DescribeParameters",
        ]
        Resource  = "*"
        Condition = local.in_region
      },
    ]
  })

  apply_policies = {
    iam     = local.apply_iam
    compute = local.apply_compute
    data    = local.apply_data
  }
}
