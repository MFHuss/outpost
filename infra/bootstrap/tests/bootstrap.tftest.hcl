# Offline test with a mocked AWS provider (no account needed).
#   cd infra/bootstrap && terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_region" {
    defaults = {
      region = "ca-west-1"
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
    }
  }

  mock_resource "aws_iam_policy" {
    defaults = {
      arn = "arn:aws:iam::123456789012:policy/mock"
    }
  }

  mock_resource "aws_kms_key" {
    defaults = {
      arn = "arn:aws:kms:ca-west-1:123456789012:key/00000000-0000-0000-0000-000000000000"
    }
  }

  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:ca-west-1:123456789012:outpost-dev-security-alerts"
    }
  }

  mock_resource "aws_cloudwatch_event_rule" {
    defaults = {
      arn = "arn:aws:events:ca-west-1:123456789012:rule/outpost-dev-guardduty-findings"
    }
  }

  mock_resource "aws_s3_bucket" {
    defaults = {
      arn = "arn:aws:s3:::outpost-tfstate-123456789012-ca-west-1"
    }
  }
}

variables {
  environment  = "dev"
  github_owner = "example-owner"
  github_repo  = "example-repo"
}

run "state_bucket_name_is_derived" {
  command = plan

  assert {
    condition     = aws_s3_bucket.state.bucket == "outpost-tfstate-123456789012-ca-west-1"
    error_message = "Unexpected state bucket name."
  }
}

run "applies" {
  command = apply

  assert {
    condition     = strcontains(output.backend_hcl, "outpost-tfstate-123456789012-ca-west-1")
    error_message = "backend_hcl output should name the state bucket."
  }
}

run "dev_has_a_plan_role_and_detection" {
  command = apply

  assert {
    condition     = output.github_plan_role_arn != null && length(module.account_security) == 1
    error_message = "dev needs the plan role, CloudTrail and GuardDuty."
  }

  assert {
    condition     = one(aws_s3_bucket_server_side_encryption_configuration.state.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "aws:kms"
    error_message = "State must be encrypted with KMS."
  }
}

run "prod_has_no_plan_role" {
  command = apply

  variables {
    environment = "prod"
  }

  assert {
    condition     = output.github_plan_role_arn == null
    error_message = "Only dev gets a plan role."
  }
}
