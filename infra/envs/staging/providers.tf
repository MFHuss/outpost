provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "outpost"
      Environment = local.environment
      ManagedBy   = "terraform"
    }
  }
}
