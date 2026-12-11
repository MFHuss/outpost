# GitHub Actions OIDC provider, the CI roles for Terraform, and the permissions
# boundary every workload role must carry (ADR 0001, ADR 0025).
#
# - apply role: scoped policies (apply-policy.tf), assumable only by the deploy
#   workflow on main, inside the GitHub environment named var.apply_environment.
# - plan role: read-only, created only where var.create_plan_role is true (dev),
#   assumable only by the terraform workflow.
# - boundary (boundary.tf): the most any role created by Terraform can do.
#
# Applied by a person (bootstrap), never by CI. No long-lived access keys.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  repo      = "${var.github_owner}/${var.github_repo}"
  oidc_host = "token.actions.githubusercontent.com"
  partition = data.aws_partition.current.partition
  account   = data.aws_caller_identity.current.account_id
  region    = data.aws_region.current.region

  account_arn = "arn:${local.partition}:iam::${local.account}"
  name        = "outpost-${var.apply_environment}"

  provider_arn = var.create_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : var.existing_oidc_provider_arn

  plan_role_arn  = "${local.account_arn}:role/${var.plan_role_name}"
  apply_role_arn = "${local.account_arn}:role/${var.apply_role_name}"
}

resource "aws_iam_openid_connect_provider" "github" {
  count = var.create_oidc_provider ? 1 : 0

  url            = "https://${local.oidc_host}"
  client_id_list = ["sts.amazonaws.com"]

  # AWS validates GitHub's certificate through its own trust store, so no
  # thumbprint is required (UNVERIFIED against the current IAM docs).
}

# ---------------------------------------------------------------------------
# Plan role
# ---------------------------------------------------------------------------

locals {
  plan_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.provider_arn }
      Condition = {
        # Pull requests from this repository and pushes to main. Workflows
        # triggered by pull requests from forks do not receive an OIDC token.
        StringEquals = {
          "${local.oidc_host}:aud" = "sts.amazonaws.com"
          "${local.oidc_host}:sub" = [
            "repo:${local.repo}:pull_request",
            "repo:${local.repo}:ref:refs/heads/main",
          ]
        }
        # Only the terraform workflow, at any ref (a pull request runs it from
        # its merge ref).
        StringLike = {
          "${local.oidc_host}:job_workflow_ref" = "${local.repo}/.github/workflows/${var.plan_workflow_file}@*"
        }
      }
    }]
  })

  plan_extra = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        # Plan reads state (covered by ReadOnlyAccess) and writes the S3 lock file.
        {
          Sid      = "StateLockFile"
          Effect   = "Allow"
          Action   = ["s3:PutObject", "s3:DeleteObject"]
          Resource = ["${var.state_bucket_arn}/*.tflock"]
        },
        # State is encrypted with a customer managed key.
        {
          Sid      = "StateKey"
          Effect   = "Allow"
          Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
          Resource = [var.state_kms_key_arn]
        },
      ],
      # Some data sources read secret values during plan (the Cognito identity
      # provider secrets). ReadOnlyAccess does not include this.
      [for arns in [var.plan_readable_secret_arns] : {
        Sid      = "ReadPlanSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = arns
      } if length(arns) > 0],
    )
  })
}

resource "aws_iam_role" "plan" {
  count = var.create_plan_role ? 1 : 0

  name                 = var.plan_role_name
  description          = "GitHub Actions: terraform plan (read-only)"
  assume_role_policy   = local.plan_trust
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "plan_read_only" {
  count = var.create_plan_role ? 1 : 0

  role       = aws_iam_role.plan[0].name
  policy_arn = "arn:${local.partition}:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "plan_extra" {
  count = var.create_plan_role ? 1 : 0

  name   = "terraform-plan"
  role   = aws_iam_role.plan[0].id
  policy = local.plan_extra
}

# ---------------------------------------------------------------------------
# Apply role
# ---------------------------------------------------------------------------

locals {
  apply_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.provider_arn }
      Condition = {
        StringEquals = {
          "${local.oidc_host}:aud" = "sts.amazonaws.com"
          "${local.oidc_host}:sub" = "repo:${local.repo}:environment:${var.apply_environment}"
          # Only the deploy workflow as it exists on main. A branch or another
          # workflow file that declares the same environment gets nothing.
          "${local.oidc_host}:job_workflow_ref" = "${local.repo}/.github/workflows/${var.apply_workflow_file}@refs/heads/main"
        }
      }
    }]
  })
}

resource "aws_iam_role" "apply" {
  name                 = var.apply_role_name
  description          = "GitHub Actions: terraform apply for ${var.apply_environment}"
  assume_role_policy   = local.apply_trust
  max_session_duration = 3600
}

resource "aws_iam_policy" "apply" {
  for_each = local.apply_policies

  name        = "${var.apply_role_name}-${each.key}"
  description = "Terraform apply for ${var.apply_environment}: ${each.key}"
  policy      = each.value
}

resource "aws_iam_role_policy_attachment" "apply" {
  for_each = local.apply_policies

  role       = aws_iam_role.apply.name
  policy_arn = aws_iam_policy.apply[each.key].arn
}

resource "aws_iam_role_policy_attachment" "apply_extra" {
  for_each = toset(var.apply_role_extra_policy_arns)

  role       = aws_iam_role.apply.name
  policy_arn = each.value
}

# Guard rails: explicit denies that hold even if someone attaches a broader
# policy later. The apply role manages the environment, never the things that
# grant it access, limit it or watch it.
locals {
  apply_guard = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ProtectCiRoles"
        Effect = "Deny"
        Action = [
          "iam:AttachRolePolicy",
          "iam:CreateRole",
          "iam:DeleteRole",
          "iam:DeleteRolePolicy",
          "iam:DetachRolePolicy",
          "iam:PassRole",
          "iam:PutRolePermissionsBoundary",
          "iam:PutRolePolicy",
          "iam:UpdateAssumeRolePolicy",
          "iam:UpdateRole",
        ]
        Resource = [local.plan_role_arn, local.apply_role_arn, local.restore_drill_role_arn, local.evidence_role_arn]
      },
      {
        Sid    = "NoNewIdentities"
        Effect = "Deny"
        Action = [
          "iam:AddClientIDToOpenIDConnectProvider",
          "iam:AddUserToGroup",
          "iam:AttachGroupPolicy",
          "iam:AttachUserPolicy",
          "iam:CreateAccessKey",
          "iam:CreateGroup",
          "iam:CreateLoginProfile",
          "iam:CreateOpenIDConnectProvider",
          "iam:CreateSAMLProvider",
          "iam:CreateUser",
          "iam:DeleteOpenIDConnectProvider",
          "iam:PutGroupPolicy",
          "iam:PutUserPolicy",
          "iam:RemoveClientIDFromOpenIDConnectProvider",
          "iam:UpdateLoginProfile",
          "iam:UpdateOpenIDConnectProviderThumbprint",
          "account:*",
          "organizations:*",
        ]
        Resource = "*"
      },
      # Managed policies (including the boundary) are created by bootstrap only.
      {
        Sid    = "NoPolicyChanges"
        Effect = "Deny"
        Action = [
          "iam:CreatePolicy",
          "iam:CreatePolicyVersion",
          "iam:DeletePolicy",
          "iam:DeletePolicyVersion",
          "iam:DeleteRolePermissionsBoundary",
          "iam:SetDefaultPolicyVersion",
        ]
        Resource = "*"
      },
      {
        Sid    = "ProtectAuditTrail"
        Effect = "Deny"
        Action = [
          "cloudtrail:DeleteTrail",
          "cloudtrail:PutEventSelectors",
          "cloudtrail:StopLogging",
          "cloudtrail:UpdateTrail",
          "guardduty:DeleteDetector",
          "guardduty:UpdateDetector",
        ]
        Resource = "*"
      },
      # The trail's log bucket and the findings topic also match the
      # outpost-<env>-* patterns the apply role is allowed. Names come from
      # modules/account-security/main.tf.
      {
        Sid    = "ProtectTrailBucket"
        Effect = "Deny"
        Action = ["s3:*"]
        Resource = [
          "arn:${local.partition}:s3:::${local.name}-trail-${local.account}",
          "arn:${local.partition}:s3:::${local.name}-trail-${local.account}/*",
        ]
      },
      {
        Sid      = "ProtectSecurityAlerts"
        Effect   = "Deny"
        Action   = ["sns:*"]
        Resource = "arn:${local.partition}:sns:${local.region}:${local.account}:${local.name}-security-alerts"
      },
      {
        Sid    = "ProtectStateBucket"
        Effect = "Deny"
        Action = [
          "s3:DeleteBucket",
          "s3:DeleteBucketPolicy",
          "s3:PutBucketPolicy",
          "s3:PutBucketVersioning",
          "s3:PutLifecycleConfiguration",
          "s3:PutEncryptionConfiguration",
          "s3:PutBucketPublicAccessBlock",
        ]
        Resource = var.state_bucket_arn
      },
      {
        Sid      = "ProtectStateKey"
        Effect   = "Deny"
        Action   = ["kms:DisableKey", "kms:PutKeyPolicy", "kms:ScheduleKeyDeletion"]
        Resource = var.state_kms_key_arn
      },
    ]
  })
}

resource "aws_iam_role_policy" "apply_guard" {
  name   = "bootstrap-guard"
  role   = aws_iam_role.apply.id
  policy = local.apply_guard
}
