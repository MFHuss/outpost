# Permissions boundary for every role Terraform creates in the environment
# (task, execution, scheduler and flow log roles). A role can do only what both
# its own policies and this allow, so a compromised apply session cannot create
# a role that does more than the app does.
#
# Adding an AWS permission to a task role means adding it here too, then
# re-applying bootstrap.

locals {
  boundary_name = "${local.name}-workload-boundary"
  arn_prefix    = "arn:${local.partition}"
  regional      = "${local.region}:${local.account}"

  boundary_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "LogsAndTelemetry"
        Effect = "Allow"
        Action = [
          "cloudwatch:PutMetricData",
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:DescribeLogGroups",
          "logs:DescribeLogStreams",
          "logs:PutLogEvents",
          "xray:Get*",
          "xray:PutTelemetryRecords",
          "xray:PutTraceSegments",
        ]
        Resource = "*"
      },
      {
        Sid    = "PullImages"
        Effect = "Allow"
        Action = [
          "ecr:BatchCheckLayerAvailability",
          "ecr:BatchGetImage",
          "ecr:GetAuthorizationToken",
          "ecr:GetDownloadUrlForLayer",
        ]
        Resource = "*"
      },
      {
        Sid    = "ReadAppSecrets"
        Effect = "Allow"
        Action = ["secretsmanager:GetSecretValue", "ssm:GetParameters"]
        Resource = [
          "${local.arn_prefix}:secretsmanager:${local.regional}:secret:outpost/${var.apply_environment}/*",
          "${local.arn_prefix}:secretsmanager:${local.regional}:secret:rds!*",
          "${local.arn_prefix}:ssm:${local.regional}:parameter/outpost/${var.apply_environment}/*",
        ]
      },
      # The key policy on the field key narrows this to the API and worker.
      {
        Sid      = "UseKeys"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey"]
        Resource = "${local.arn_prefix}:kms:${local.regional}:key/*"
      },
      {
        Sid      = "MediaObjects"
        Effect   = "Allow"
        Action   = ["s3:DeleteObject", "s3:GetObject", "s3:GetObjectVersion", "s3:PutObject"]
        Resource = "${local.arn_prefix}:s3:::${local.name}-*/*"
      },
      {
        Sid      = "MediaBucketList"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = "${local.arn_prefix}:s3:::${local.name}-*"
      },
      {
        Sid      = "InvalidateCdn"
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = "${local.arn_prefix}:cloudfront::${local.account}:distribution/*"
      },
      {
        Sid    = "Queues"
        Effect = "Allow"
        Action = [
          "sqs:ChangeMessageVisibility",
          "sqs:DeleteMessage",
          "sqs:GetQueueAttributes",
          "sqs:GetQueueUrl",
          "sqs:ReceiveMessage",
          "sqs:SendMessage",
        ]
        Resource = "${local.arn_prefix}:sqs:${local.regional}:${local.name}-*"
      },
      {
        Sid    = "Schedules"
        Effect = "Allow"
        Action = [
          "scheduler:CreateSchedule",
          "scheduler:DeleteSchedule",
          "scheduler:GetSchedule",
          "scheduler:UpdateSchedule",
        ]
        Resource = "${local.arn_prefix}:scheduler:${local.regional}:schedule/${local.name}/*"
      },
      {
        Sid       = "PassSchedulerRole"
        Effect    = "Allow"
        Action    = ["iam:PassRole"]
        Resource  = "${local.account_arn}:role/${local.name}-scheduler"
        Condition = { StringEquals = { "iam:PassedToService" = "scheduler.amazonaws.com" } }
      },
      {
        Sid      = "CognitoUsers"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminDeleteUser", "cognito-idp:AdminGetUser"]
        Resource = "${local.arn_prefix}:cognito-idp:${local.regional}:userpool/*"
      },
      {
        Sid      = "DatabaseSignIn"
        Effect   = "Allow"
        Action   = ["rds-db:connect"]
        Resource = "${local.arn_prefix}:rds-db:${local.regional}:dbuser:*/*"
      },
      {
        Sid    = "ModerationEmailAndExec"
        Effect = "Allow"
        Action = [
          "rekognition:DetectModerationLabels",
          "ses:SendEmail",
          "ses:SendRawEmail",
          "ssmmessages:CreateControlChannel",
          "ssmmessages:CreateDataChannel",
          "ssmmessages:OpenControlChannel",
          "ssmmessages:OpenDataChannel",
        ]
        Resource = "*"
      },
    ]
  })
}

resource "aws_iam_policy" "boundary" {
  name        = local.boundary_name
  description = "Upper limit for roles Terraform creates in ${var.apply_environment}"
  policy      = local.boundary_policy
}
