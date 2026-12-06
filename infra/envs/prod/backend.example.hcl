# Copy to backend.hcl (ignored by git) and fill in from the bootstrap outputs:
#   terraform init -backend-config=backend.hcl
bucket = "outpost-tfstate-<account-id>-ca-west-1"
region = "ca-west-1"
