# Private bucket for copies of people's data (ADR 0051). The API presigns
# short downloads from it and the worker writes and deletes the files. Nothing
# else reads it: no CloudFront, no CORS (downloads are plain navigations), no
# public access, no versioning (a deleted copy must be gone, not kept as an
# old version).
#
# Object layout (set by the app):
#   exports/<export id>/data.json
#   exports/<export id>/data.html
#
# The app deletes each copy itself when its retention ends (housekeeping, the
# person deleting it, account deletion). The lifecycle rule here is only a
# safety net behind that: it removes anything the app missed, one day after
# the app would have.

data "aws_caller_identity" "current" {}

locals {
  bucket_name = "${var.name}-exports-${data.aws_caller_identity.current.account_id}"

  # Whole days, rounded up, plus one day so the app's own deletion always runs
  # first. Lifecycle expiry timing is UNVERIFIED: S3 documents that rules run
  # on a daily cycle and objects can outlive the date by up to a day.
  expiration_days = ceil(var.retention_hours / 24) + 1
}

resource "aws_s3_bucket" "this" {
  #checkov:skip=CKV_AWS_21:Not versioned on purpose. A copy the app deletes must be gone, not kept as an old version (ADR 0051).
  bucket        = local.bucket_name
  force_destroy = var.force_destroy
}

resource "aws_s3_bucket_ownership_controls" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# No aws_s3_bucket_versioning resource on purpose: an unversioned bucket
# really deletes an object when the app deletes it.

resource "aws_s3_bucket_lifecycle_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    id     = "safety-net"
    status = "Enabled"

    # The whole bucket: it holds nothing but copies under the prefix.
    filter {}

    expiration {
      days = local.expiration_days
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

data "aws_iam_policy_document" "bucket" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.this.arn,
      "${aws_s3_bucket.this.arn}/*",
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

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.bucket.json

  depends_on = [aws_s3_bucket_public_access_block.this]
}
