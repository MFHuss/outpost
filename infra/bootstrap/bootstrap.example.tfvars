# Copy to <env>.tfvars (ignored by git), one per account, and fill in:
#   terraform apply -var-file=dev.tfvars

environment = "dev"
region      = "ca-west-1"

# Where GuardDuty findings go.
# security_alert_email = "alerts@example.com"

# The GitHub repository that runs the workflows.
github_owner = "<github-user-or-org>"
github_repo  = "<repository-name>"
