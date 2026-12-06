# Offline tests with a mocked AWS provider.
#
#   cd infra/modules/map-tiles && terraform init && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_cloudfront_cache_policy" {
    defaults = {
      id = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  name = "outpost-test"
}

run "private_bucket_behind_cloudfront" {
  command = apply

  assert {
    condition     = output.bucket_name == "outpost-test-tiles-123456789012"
    error_message = "The bucket name should be <name>-tiles-<account id>."
  }

  assert {
    condition     = aws_s3_bucket_public_access_block.this.block_public_acls && aws_s3_bucket_public_access_block.this.block_public_policy && aws_s3_bucket_public_access_block.this.restrict_public_buckets
    error_message = "The tiles bucket must block all public access (CloudFront reads it through Origin Access Control)."
  }

  assert {
    condition     = aws_cloudfront_distribution.this.default_cache_behavior[0].viewer_protocol_policy == "redirect-to-https"
    error_message = "Tiles must only be served over HTTPS."
  }

  assert {
    condition     = startswith(output.style_url, "https://") && endswith(output.style_url, "/style.json")
    error_message = "style_url should be the https URL of style.json."
  }
}

run "cors_exposes_range_headers" {
  command = plan

  variables {
    cors_allowed_origins = ["https://outpost.example"]
  }

  assert {
    condition     = contains(aws_cloudfront_response_headers_policy.tiles.cors_config[0].access_control_expose_headers[0].items, "Content-Range")
    error_message = "Content-Range must be exposed so PMTiles range reads work cross-origin."
  }

  assert {
    condition     = contains(aws_cloudfront_response_headers_policy.tiles.cors_config[0].access_control_allow_origins[0].items, "https://outpost.example")
    error_message = "cors_allowed_origins is not applied."
  }
}
