# Offline tests with a mocked AWS provider.
#
#   cd infra/modules/s3-media && terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  name              = "outpost-test"
  enable_cloudfront = true
}

# Event recap photos (ADR 0050) live under recaps/ and are never served: the CDN
# reads the bucket through the /public origin path, and the bucket policy lets
# CloudFront read public/* and nothing else.
run "cdn_cannot_serve_recap_photos" {
  command = apply

  assert {
    condition     = one(aws_cloudfront_distribution.this[0].origin).origin_path == "/public"
    error_message = "CloudFront's origin path must be /public, so no URL maps outside public/."
  }

  assert {
    condition = alltrue([
      for s in data.aws_iam_policy_document.bucket.statement :
      toset(s.resources) == toset(["${aws_s3_bucket.this.arn}/public/*"])
      if anytrue([for p in coalesce(s.principals, []) : contains(p.identifiers, "cloudfront.amazonaws.com")])
    ]) && anytrue([for s in data.aws_iam_policy_document.bucket.statement : s.sid == "AllowCloudFrontReadPublic"])
    error_message = "The only CloudFront grant must be s3:GetObject on public/*."
  }

  assert {
    condition     = output.recaps_objects_arn == "${aws_s3_bucket.this.arn}/recaps/*"
    error_message = "recaps_objects_arn must cover recaps/* only."
  }

  assert {
    condition     = !anytrue([for s in data.aws_iam_policy_document.bucket.statement : anytrue([for r in s.resources : strcontains(r, "/recaps")])])
    error_message = "No bucket policy statement may grant anything on recaps/."
  }
}

run "recaps_prefix_cannot_be_the_public_one" {
  command = plan

  variables {
    recaps_prefix = "public"
  }

  expect_failures = [var.recaps_prefix]
}
