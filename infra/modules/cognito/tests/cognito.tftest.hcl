# Offline tests with a mocked AWS provider: no account or credentials needed.
#
#   cd infra/modules/cognito && terraform init && terraform test

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = {
      region = "ca-west-1"
    }
  }

  mock_resource "aws_cognito_user_pool" {
    defaults = {
      id  = "ca-west-1_TESTPOOL"
      arn = "arn:aws:cognito-idp:ca-west-1:123456789012:userpool/ca-west-1_TESTPOOL"
    }
  }
}

variables {
  name          = "outpost-test"
  callback_urls = ["https://dev.example.com/auth/callback"]
}

run "password_only_without_ses" {
  command = plan

  assert {
    condition     = tolist(aws_cognito_user_pool.this.sign_in_policy[0].allowed_first_auth_factors) == tolist(["PASSWORD"])
    error_message = "Without an SES identity the pool must allow PASSWORD only: EMAIL_OTP needs SES."
  }

  assert {
    condition     = aws_cognito_user_pool.this.email_configuration[0].email_sending_account == "COGNITO_DEFAULT"
    error_message = "Without an SES identity the pool must use Cognito's built-in sender."
  }
}

# A Calgary pool sends through an identity in Canada (Central).
run "calgary_pool_accepts_an_identity_in_canada_central" {
  command = plan

  variables {
    ses_email = {
      identity_arn = "arn:aws:ses:ca-central-1:123456789012:identity/example.com"
      from_address = "no-reply@example.com"
    }
  }

  assert {
    condition     = contains(aws_cognito_user_pool.this.sign_in_policy[0].allowed_first_auth_factors, "EMAIL_OTP")
    error_message = "EMAIL_OTP must be allowed once an SES identity is set."
  }

  assert {
    condition     = aws_cognito_user_pool.this.email_configuration[0].email_sending_account == "DEVELOPER"
    error_message = "With an SES identity the pool must send through it."
  }
}

run "calgary_pool_warns_about_an_identity_in_calgary" {
  command = plan

  variables {
    ses_email = {
      identity_arn = "arn:aws:ses:ca-west-1:123456789012:identity/example.com"
      from_address = "no-reply@example.com"
    }
  }

  expect_failures = [check.ses_identity_region]
}
