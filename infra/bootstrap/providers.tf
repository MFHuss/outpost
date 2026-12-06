provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "outpost"
      Environment = var.environment
      ManagedBy   = "terraform"
      Component   = "bootstrap"
    }
  }
}
