# RDS for PostgreSQL in private subnets.
#
# PostGIS is not configured here: it is a Postgres extension that the first
# Prisma migration enables with `CREATE EXTENSION IF NOT EXISTS postgis;`.
# RDS for PostgreSQL ships the extension, so no parameter group change is
# needed for it (UNVERIFIED for the exact Postgres 17 minor version).
#
# Point-in-time recovery is automatic on RDS whenever backup_retention_period
# is greater than 0.

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.subnet_ids

  tags = { Name = var.name }
}

resource "aws_security_group" "this" {
  name        = "${var.name}-db"
  description = "Postgres, reachable only from the listed app security groups"
  vpc_id      = var.vpc_id

  tags = { Name = "${var.name}-db" }
}

# Keys are static names (api, worker) so for_each works before the security
# groups exist.
resource "aws_vpc_security_group_ingress_rule" "from_app" {
  for_each = var.allowed_security_group_ids

  security_group_id            = aws_security_group.this.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "Postgres from ${each.key}"
}

# No egress rules: the database never initiates connections.

resource "aws_db_parameter_group" "this" {
  name        = "${var.name}-pg${var.engine_major_version}"
  family      = "postgres${var.engine_major_version}"
  description = "Outpost Postgres ${var.engine_major_version} parameters"

  # Reject any connection that is not TLS.
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }

  # Log statements slower than this many milliseconds (-1 disables).
  parameter {
    name  = "log_min_duration_statement"
    value = tostring(var.log_min_duration_statement_ms)
  }

  lifecycle {
    create_before_destroy = true
  }
}

# Pre-create the log group so it gets a retention period. RDS would otherwise
# create it with no expiry.
resource "aws_cloudwatch_log_group" "postgresql" {
  count = contains(var.cloudwatch_logs_exports, "postgresql") ? 1 : 0

  name              = "/aws/rds/instance/${var.name}/postgresql"
  retention_in_days = var.log_retention_days
}

resource "aws_db_instance" "this" {
  identifier = var.name

  engine                     = "postgres"
  engine_version             = var.engine_major_version
  auto_minor_version_upgrade = true
  instance_class             = var.instance_class
  parameter_group_name       = aws_db_parameter_group.this.name

  storage_type          = "gp3"
  allocated_storage     = var.allocated_storage_gb
  max_allocated_storage = var.max_allocated_storage_gb
  storage_encrypted     = true

  db_name  = var.database_name
  username = var.master_username

  # RDS generates the master password and keeps it in Secrets Manager, with
  # automatic rotation (every 7 days by default, UNVERIFIED). The app must
  # read the secret when it opens new connections, not only at start-up,
  # or new connections will fail after a rotation.
  manage_master_user_password = true

  # Lets the app sign in with short-lived IAM tokens instead of a password
  # (ADR 0022). Needs an `outpost_app` database role granted rds_iam, which
  # the deploy creates after migrations. Harmless while unused.
  iam_database_authentication_enabled = true

  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [aws_security_group.this.id]
  publicly_accessible    = false
  multi_az               = var.multi_az

  backup_retention_period  = var.backup_retention_days
  backup_window            = "08:00-09:00" # UTC, about 2 a.m. in Calgary
  maintenance_window       = "sun:09:30-sun:10:30"
  copy_tags_to_snapshot    = true
  delete_automated_backups = false

  deletion_protection       = var.deletion_protection
  skip_final_snapshot       = var.skip_final_snapshot
  final_snapshot_identifier = var.skip_final_snapshot ? null : "${var.name}-final"

  # Off by default for cost. Enable per environment when needed.
  performance_insights_enabled = var.performance_insights_enabled

  enabled_cloudwatch_logs_exports = var.cloudwatch_logs_exports

  apply_immediately = var.apply_immediately

  depends_on = [aws_cloudwatch_log_group.postgresql]
}
