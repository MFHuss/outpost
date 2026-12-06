terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Partial configuration. On the very first run in an account the bucket does
  # not exist yet, so README.md explains how to start with local state (an
  # ignored backend_override.tf) and then migrate into this backend.
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}
