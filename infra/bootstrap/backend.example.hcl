# Copy to backend.hcl (ignored by git) after the first apply, filled in from
# the backend_hcl output, then migrate the local state:
#   terraform init -migrate-state -backend-config=backend.hcl
bucket = "outpost-tfstate-<account-id>-ca-west-1"
region = "ca-west-1"
