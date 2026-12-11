# Bootstrap: run once per AWS account (outpost-dev, outpost-staging,
# outpost-prod) with human credentials from IAM Identity Center. Creates:
#
# - the S3 bucket (and KMS key) that holds Terraform state for that account;
# - the GitHub Actions OIDC provider, the CI roles and the permissions boundary;
# - CloudTrail and GuardDuty.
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

# Customer managed key: state can hold identity provider secrets (ADR 0025).
# The default key policy lets IAM policies in the account grant use. About US$1
# a month (UNVERIFIED).
resource "aws_kms_key" "state" {
  description             = "outpost-${var.environment} Terraform state"
  enable_key_rotation     = true
  deletion_window_in_days = 30

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_alias" "state" {
  name          = "alias/outpost-${var.environment}-tfstate"
  target_key_id = aws_kms_key.state.key_id
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.state.arn
    }

    bucket_key_enabled = true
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
  state_kms_key_arn = aws_kms_key.state.arn

  create_oidc_provider       = var.create_oidc_provider
  existing_oidc_provider_arn = var.existing_oidc_provider_arn

  # Pull requests plan against dev only. The plan role can read state, so
  # staging and prod accounts do not get one.
  create_plan_role = var.environment == "dev"

  plan_role_name  = "outpost-${var.environment}-github-plan"
  apply_role_name = "outpost-${var.environment}-github-apply"

  # Plan reads the Cognito identity provider secrets and the on-call endpoint
  # (ADR 0043) through data sources.
  plan_readable_secret_arns = [
    "arn:aws:secretsmanager:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:secret:outpost/${var.environment}/idp/*",
    "arn:aws:secretsmanager:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:secret:outpost/${var.environment}/oncall/*",
  ]

  # Assurance roles (ADR 0042 and 0044).
  create_restore_drill_role = var.restore_drill_role
  restore_drill_role_name   = "outpost-${var.environment}-github-restore-drill"
  create_evidence_role      = var.evidence_role
  evidence_role_name        = "outpost-${var.environment}-github-evidence"
}

# ---------------------------------------------------------------------------
# Detection: CloudTrail, GuardDuty
# ---------------------------------------------------------------------------

module "account_security" {
  source = "../modules/account-security"
  count  = var.enable_account_security ? 1 : 0

  name             = "outpost-${var.environment}"
  state_bucket_arn = aws_s3_bucket.state.arn
  alert_email      = var.security_alert_email

  oncall_endpoint_secret_arn = var.security_oncall_endpoint_secret_arn
  trail_object_lock_mode     = var.trail_object_lock_mode
}
