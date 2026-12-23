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

# Both apps send people to the hosted pages, and only managed login (version 2,
# with a branding style for the client) has the email-code step.
run "hosted_pages_use_managed_login_with_a_branding_style" {
  command = plan

  variables {
    domain_prefix = "outpost-test"
  }

  assert {
    condition     = aws_cognito_user_pool_domain.this[0].managed_login_version == 2
    error_message = "The hosted domain must use managed login (2): the classic hosted UI has no email-code sign-in."
  }

  assert {
    condition     = length(aws_cognito_managed_login_branding.web) == 1
    error_message = "Managed login serves no pages for the web client until it has a branding style."
  }

  assert {
    condition     = aws_cognito_managed_login_branding.web[0].use_cognito_provided_values == true
    error_message = "The branding style should start from Cognito's default look."
  }
}

run "no_branding_style_without_a_domain" {
  command = plan

  assert {
    condition     = length(aws_cognito_managed_login_branding.web) == 0
    error_message = "Without a hosted domain there are no pages to style."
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
