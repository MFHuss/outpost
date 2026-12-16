# Offline tests with a mocked AWS provider.
#
#   cd infra/modules/s3-exports && terraform init && terraform test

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

# The retention is the owner's decision: there is no default to fall back on.
variables {
  name            = "outpost-test"
  retention_hours = 48
}

run "private_bucket_with_a_safety_net" {
  command = apply

  assert {
    condition     = output.bucket_name == "outpost-test-exports-123456789012"
    error_message = "The bucket name should be <name>-exports-<account id>."
  }

  assert {
    condition     = aws_s3_bucket_public_access_block.this.block_public_acls && aws_s3_bucket_public_access_block.this.ignore_public_acls && aws_s3_bucket_public_access_block.this.block_public_policy && aws_s3_bucket_public_access_block.this.restrict_public_buckets
    error_message = "The exports bucket must block all public access."
  }

  assert {
    condition     = one(aws_s3_bucket_ownership_controls.this.rule).object_ownership == "BucketOwnerEnforced"
    error_message = "ACLs must be disabled (BucketOwnerEnforced)."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.this.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "Objects must be encrypted with AES256."
  }

  assert {
    condition     = length(data.aws_iam_policy_document.bucket.statement) == 1 && one(data.aws_iam_policy_document.bucket.statement).effect == "Deny" && one(one(data.aws_iam_policy_document.bucket.statement).condition).variable == "aws:SecureTransport"
    error_message = "The bucket policy must be exactly one statement denying requests that are not over TLS."
  }

  # A versioned bucket would keep a copy the app thinks it deleted, so the
  # module must never declare a versioning resource.
  assert {
    condition     = !strcontains(file("${path.module}/main.tf"), "resource \"aws_s3_bucket_versioning\"")
    error_message = "The exports bucket must not be versioned."
  }
}

run "lifecycle_is_one_day_behind_the_app" {
  command = plan

  assert {
    condition     = output.expiration_days == 3
    error_message = "48 hours of retention should give a 3 day safety net (2 days, plus one)."
  }

  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.this.rule).status == "Enabled" && one(one(aws_s3_bucket_lifecycle_configuration.this.rule).expiration).days == 3 && one(aws_s3_bucket_lifecycle_configuration.this.rule).filter[0].prefix == "exports/"
    error_message = "The lifecycle rule should expire objects under exports/ after the safety-net days."
  }
}

run "partial_days_round_up" {
  command = plan

  variables {
    retention_hours = 25
  }

  assert {
    condition     = output.expiration_days == 3
    error_message = "25 hours is 2 days rounded up, so the safety net is 3 days."
  }
}

run "retention_below_one_hour_is_refused" {
  command = plan

  variables {
    retention_hours = 0
  }

  expect_failures = [var.retention_hours]
}

run "retention_above_the_app_limit_is_refused" {
  command = plan

  variables {
    retention_hours = 721
  }

  expect_failures = [var.retention_hours]
}
