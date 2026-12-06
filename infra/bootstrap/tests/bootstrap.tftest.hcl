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
