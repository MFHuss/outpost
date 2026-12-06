# rds

Amazon RDS for PostgreSQL 17 in private subnets.

- db.t4g.micro, 20 GB gp3 with storage autoscaling up to 100 GB, encrypted at rest.
- Master password managed by RDS in Secrets Manager (`manage_master_user_password`). No password ever appears in Terraform code or state.
- Parameter group forces TLS (`rds.force_ssl = 1`) and logs slow statements.
- Automated backups (7 days by default), which also gives point-in-time recovery.
- Deletion protection is a variable (on by default; the dev root turns it off).
- Performance Insights is off by default for cost.
- Reachable only from the security groups passed in `allowed_security_group_ids`.

## PostGIS

PostGIS is an extension, not an instance setting. The first Prisma migration runs `CREATE EXTENSION IF NOT EXISTS postgis;`.

## Things the app must handle

- **Password rotation.** RDS rotates the managed master password automatically (default 7 days, UNVERIFIED). ECS injects secrets only when a task starts, so the app should fetch the secret when it opens new pooled connections, or use a separate application user whose password it controls. See the root README.
- **TLS.** Connections must use TLS and should verify the RDS CA bundle.

## Before risky migrations

Take a restore point (Taggr lesson): a manual snapshot of `instance_identifier` plus a git tag.
