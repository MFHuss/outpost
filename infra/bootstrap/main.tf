# Bootstrap: run once per AWS account (outpost-dev, outpost-staging,
# outpost-prod) with human credentials from IAM Identity Center. Creates:
#
# - the S3 bucket that holds Terraform state for that account;
# - the GitHub Actions OIDC provider and the plan and apply roles.
#
# The first run uses local state, because the bucket it would store state in
# does not exist yet. Afterwards the state is migrated into the bucket. See
# README.md.

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  # Globally unique without committing the account ID anywhere.
  state_bucket_name = coalesce(
    var.state_bucket_name,
    "outpost-tfstate-${data.aws_caller_identity.current.account_id}-${data.aws_region.current.region}",
  )
}

# ---------------------------------------------------------------------------
# State bucket
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket_name

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket = aws_s3_bucket.state.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id

  versioning_configuration {
    status = "Enabled"
  }
}

# SSE-S3. A customer-managed KMS key would add about US$1 a month plus
# request charges (UNVERIFIED) and key-policy management; revisit for prod.
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    id     = "state-history"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days           = var.state_version_retention_days
      newer_noncurrent_versions = 20
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.state]
}

data "aws_iam_policy_document" "state" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.state.arn,
      "${aws_s3_bucket.state.arn}/*",
    ]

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
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state.json

  depends_on = [aws_s3_bucket_public_access_block.state]
}

# ---------------------------------------------------------------------------
# GitHub Actions OIDC and CI roles
# ---------------------------------------------------------------------------

module "github_oidc" {
  source = "../modules/github-oidc"

  github_owner      = var.github_owner
  github_repo       = var.github_repo
  apply_environment = var.environment
  state_bucket_arn  = aws_s3_bucket.state.arn

  create_oidc_provider       = var.create_oidc_provider
  existing_oidc_provider_arn = var.existing_oidc_provider_arn

  plan_role_name  = "outpost-${var.environment}-github-plan"
  apply_role_name = "outpost-${var.environment}-github-apply"

  # Plan reads the Cognito identity provider secrets through data sources.
  plan_readable_secret_arns = [
    "arn:aws:secretsmanager:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:secret:outpost/${var.environment}/idp/*",
  ]
}
