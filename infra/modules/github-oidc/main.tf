# GitHub Actions OIDC provider and two roles for Terraform in CI (ADR 0001):
#
# - plan role: read-only access, assumable from pull requests and from main.
# - apply role: broad access, assumable only by jobs that run in the GitHub
#   environment named var.apply_environment. Restrict that environment to the
#   main branch (and add required reviewers for staging and prod) in the
#   GitHub repository settings; the IAM trust policy cannot see the branch
#   when a job uses an environment.
#
# No long-lived access keys exist anywhere.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  repo        = "${var.github_owner}/${var.github_repo}"
  oidc_host   = "token.actions.githubusercontent.com"
  account_arn = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}"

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

data "aws_iam_policy_document" "plan_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }

    # Pull requests from this repository and pushes to main. Workflows
    # triggered by pull requests from forks do not receive an OIDC token.
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values = [
        "repo:${local.repo}:pull_request",
        "repo:${local.repo}:ref:refs/heads/main",
      ]
    }
  }
}

resource "aws_iam_role" "plan" {
  name                 = var.plan_role_name
  description          = "GitHub Actions: terraform plan (read-only)"
  assume_role_policy   = data.aws_iam_policy_document.plan_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "plan_read_only" {
  role       = aws_iam_role.plan.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/ReadOnlyAccess"
}

data "aws_iam_policy_document" "plan_extra" {
  # Plan reads state (covered by ReadOnlyAccess) and writes the S3 lock file.
  statement {
    sid       = "StateLockFile"
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.state_bucket_arn}/*.tflock"]
  }

  # Some data sources read secret values during plan (for example the Cognito
  # identity provider secrets). ReadOnlyAccess does not include this.
  dynamic "statement" {
    for_each = length(var.plan_readable_secret_arns) > 0 ? [1] : []

    content {
      sid       = "ReadPlanSecrets"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = var.plan_readable_secret_arns
    }
  }
}

resource "aws_iam_role_policy" "plan_extra" {
  name   = "terraform-plan"
  role   = aws_iam_role.plan.id
  policy = data.aws_iam_policy_document.plan_extra.json
}

# ---------------------------------------------------------------------------
# Apply role
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "apply_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values   = ["repo:${local.repo}:environment:${var.apply_environment}"]
    }
  }
}

resource "aws_iam_role" "apply" {
  name                 = var.apply_role_name
  description          = "GitHub Actions: terraform apply for ${var.apply_environment}"
  assume_role_policy   = data.aws_iam_policy_document.apply_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "apply" {
  for_each = toset(var.apply_role_policy_arns)

  role       = aws_iam_role.apply.name
  policy_arn = each.value
}

# Guard rails: the apply role manages the environment, never the bootstrap
# resources that grant it access.
data "aws_iam_policy_document" "apply_guard" {
  statement {
    sid    = "ProtectCiRoles"
    effect = "Deny"
    actions = [
      "iam:AttachRolePolicy",
      "iam:DeleteRole",
      "iam:DeleteRolePermissionsBoundary",
      "iam:DeleteRolePolicy",
      "iam:DetachRolePolicy",
      "iam:PutRolePermissionsBoundary",
      "iam:PutRolePolicy",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
    ]
    resources = [local.plan_role_arn, local.apply_role_arn]
  }

  statement {
    sid    = "ProtectOidcProvider"
    effect = "Deny"
    actions = [
      "iam:AddClientIDToOpenIDConnectProvider",
      "iam:DeleteOpenIDConnectProvider",
      "iam:RemoveClientIDFromOpenIDConnectProvider",
      "iam:UpdateOpenIDConnectProviderThumbprint",
    ]
    resources = [local.provider_arn]
  }

  statement {
    sid    = "ProtectStateBucket"
    effect = "Deny"
    actions = [
      "s3:DeleteBucket",
      "s3:DeleteBucketPolicy",
      "s3:PutBucketPolicy",
      "s3:PutBucketVersioning",
      "s3:PutLifecycleConfiguration",
      "s3:PutEncryptionConfiguration",
      "s3:PutBucketPublicAccessBlock",
    ]
    resources = [var.state_bucket_arn]
  }
}

resource "aws_iam_role_policy" "apply_guard" {
  name   = "bootstrap-guard"
  role   = aws_iam_role.apply.id
  policy = data.aws_iam_policy_document.apply_guard.json
}
