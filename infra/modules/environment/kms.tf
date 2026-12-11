# Key policy for the field encryption key (ADR 0025). Without it, the default
# policy lets any IAM administrator in the account decrypt private interests and
# addresses. Here the account may manage the key, but only the API and worker
# task roles may use it, each for its own purposes.
#
# An administrator can still rewrite this policy; CloudTrail records it.
#
# The roles are matched with aws:PrincipalArn rather than listed as principals,
# so the policy does not depend on them existing yet.

locals {
  account_root_arn = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root"
  task_role_prefix = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:role/${local.name}"

  api_key_purposes    = ["sensitive_interests", "event_private_place"]
  worker_key_purposes = ["event_private_place"]

  fields_key_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AccountManagesTheKey"
        Effect    = "Allow"
        Principal = { AWS = local.account_root_arn }
        Action = [
          "kms:CancelKeyDeletion",
          "kms:CreateAlias",
          "kms:DeleteAlias",
          "kms:DescribeKey",
          "kms:DisableKey",
          "kms:DisableKeyRotation",
          "kms:EnableKey",
          "kms:EnableKeyRotation",
          "kms:GetKeyPolicy",
          "kms:GetKeyRotationStatus",
          "kms:ListGrants",
          "kms:ListKeyPolicies",
          "kms:ListResourceTags",
          "kms:PutKeyPolicy",
          "kms:RevokeGrant",
          "kms:ScheduleKeyDeletion",
          "kms:TagResource",
          "kms:UntagResource",
          "kms:UpdateAlias",
          "kms:UpdateKeyDescription",
        ]
        Resource = "*"
      },
      {
        Sid       = "ApiEncryptsAndDecrypts"
        Effect    = "Allow"
        Principal = { AWS = local.account_root_arn }
        Action    = ["kms:Decrypt", "kms:Encrypt"]
        Resource  = "*"
        Condition = {
          ArnEquals    = { "aws:PrincipalArn" = "${local.task_role_prefix}-api-task" }
          StringEquals = { "kms:EncryptionContext:purpose" = local.api_key_purposes }
        }
      },
      {
        Sid       = "WorkerReadsPrivatePlaces"
        Effect    = "Allow"
        Principal = { AWS = local.account_root_arn }
        Action    = ["kms:Decrypt"]
        Resource  = "*"
        Condition = {
          ArnEquals    = { "aws:PrincipalArn" = "${local.task_role_prefix}-worker-task" }
          StringEquals = { "kms:EncryptionContext:purpose" = local.worker_key_purposes }
        }
      },
    ]
  })
}

resource "aws_kms_key_policy" "fields" {
  key_id = aws_kms_key.fields.key_id
  policy = local.fields_key_policy
}
