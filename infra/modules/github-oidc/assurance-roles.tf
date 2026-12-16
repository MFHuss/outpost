# Roles that produce audit evidence rather than change the environment.
#
# - restore drill (ADR 0042): restores the environment's database to a new,
#   throwaway instance, checks it (including the restore-check data check as
#   a one-off ECS task, SOC-APP-10), and deletes it. Assumable only by
#   restore-drill.yml on main, inside the GitHub environment, so a prod drill
#   waits for the same approval as a prod deploy.
# - evidence (ADR 0044): the AWS managed SecurityAudit policy, which reads
#   configuration and metadata but no data. Assumable only by evidence.yml
#   running on main (schedule or manual run).

locals {
  restore_drill_role_arn = "${local.account_arn}:role/${var.restore_drill_role_name}"
  evidence_role_arn      = "${local.account_arn}:role/${var.evidence_role_name}"

  rds_arn  = "arn:${local.partition}:rds:${local.region}:${local.account}"
  ecs_arn  = "arn:${local.partition}:ecs:${local.region}:${local.account}"
  logs_arn = "arn:${local.partition}:logs:${local.region}:${local.account}"

  # The data check (SOC-APP-10) runs the environment's migrate task definition
  # once against the copy. Names follow infra/modules/environment and
  # infra/modules/ecs-service: cluster outpost-<env>, task family
  # outpost-<env>-migrate with roles <family>-execution and <family>-task, log
  # group /ecs/<family>; the network settings are read from the worker service.
  drill_cluster_arn   = "${local.ecs_arn}:cluster/${local.name}"
  drill_check_family  = "${local.name}-migrate"
  drill_check_roles   = ["${local.account_arn}:role/${local.drill_check_family}-execution", "${local.account_arn}:role/${local.drill_check_family}-task"]
  drill_check_log_arn = "${local.logs_arn}:log-group:/ecs/${local.drill_check_family}:log-stream:*"
}

# ---------------------------------------------------------------------------
# Restore drill
# ---------------------------------------------------------------------------

locals {
  restore_drill_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.provider_arn }
      Condition = {
        StringEquals = {
          "${local.oidc_host}:aud"              = "sts.amazonaws.com"
          "${local.oidc_host}:sub"              = "repo:${local.repo}:environment:${var.apply_environment}"
          "${local.oidc_host}:job_workflow_ref" = "${local.repo}/.github/workflows/${var.restore_drill_workflow_file}@refs/heads/main"
        }
      }
    }]
  })

  # The drill instance is always named <env db>-drill-<something>, so the role
  # can create and delete those and nothing else. Restoring also needs the
  # source instance, its subnet group and its parameter group (UNVERIFIED: the
  # exact resource list RDS checks on RestoreDBInstanceToPointInTime).
  restore_drill_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Describe"
        Effect   = "Allow"
        Action   = ["rds:DescribeDBInstances", "rds:DescribeDBSnapshots", "rds:DescribeDBInstanceAutomatedBackups", "rds:ListTagsForResource"]
        Resource = "*"
      },
      {
        Sid    = "RestoreToDrillInstance"
        Effect = "Allow"
        Action = ["rds:RestoreDBInstanceToPointInTime", "rds:AddTagsToResource"]
        Resource = [
          "${local.rds_arn}:db:${local.name}",
          "${local.rds_arn}:db:${local.name}-drill-*",
          "${local.rds_arn}:subgrp:${local.name}",
          "${local.rds_arn}:pg:${local.name}-*",
          "${local.rds_arn}:og:*",
          "${local.rds_arn}:auto-backup:*",
        ]
      },
      {
        Sid      = "DeleteDrillInstanceOnly"
        Effect   = "Allow"
        Action   = ["rds:DeleteDBInstance"]
        Resource = "${local.rds_arn}:db:${local.name}-drill-*"
      },
      # The restored copy is encrypted with the same key as the source.
      {
        Sid       = "UseKeyThroughRds"
        Effect    = "Allow"
        Action    = ["kms:CreateGrant", "kms:DescribeKey"]
        Resource  = "*"
        Condition = { StringEquals = { "kms:ViaService" = "rds.${local.region}.amazonaws.com" } }
      },
      # Data check. The role never reads the database secret: ECS injects the
      # master credentials into the task from the migrate execution role.
      # What this grants in effect: the run-task overrides (command and
      # environment) cannot be limited by IAM, so whoever can use this role
      # can run any command in the migrate task, which holds the master
      # credentials. That is why the role trusts only restore-drill.yml on
      # main inside the GitHub environment (reviewed code, and the
      # environment's approval for staging and prod).
      {
        Sid      = "ReadWorkerNetworkSettings"
        Effect   = "Allow"
        Action   = ["ecs:DescribeServices"]
        Resource = "${local.ecs_arn}:service/${local.name}/${local.name}-worker"
      },
      {
        Sid       = "RunDataCheckTask"
        Effect    = "Allow"
        Action    = ["ecs:RunTask"]
        Resource  = "${local.ecs_arn}:task-definition/${local.drill_check_family}:*"
        Condition = { ArnEquals = { "ecs:cluster" = local.drill_cluster_arn } }
      },
      {
        Sid      = "WatchDataCheckTask"
        Effect   = "Allow"
        Action   = ["ecs:DescribeTasks", "ecs:StopTask"]
        Resource = "${local.ecs_arn}:task/${local.name}/*"
      },
      {
        Sid       = "PassDataCheckTaskRoles"
        Effect    = "Allow"
        Action    = ["iam:PassRole"]
        Resource  = local.drill_check_roles
        Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } }
      },
      {
        Sid      = "ReadDataCheckLog"
        Effect   = "Allow"
        Action   = ["logs:GetLogEvents"]
        Resource = local.drill_check_log_arn
      },
      {
        Sid      = "NetworkLookups"
        Effect   = "Allow"
        Action   = ["ec2:DescribeSecurityGroups", "ec2:DescribeSubnets", "ec2:DescribeVpcs", "ec2:DescribeAvailabilityZones"]
        Resource = "*"
      },
    ]
  })
}

resource "aws_iam_role" "restore_drill" {
  count = var.create_restore_drill_role ? 1 : 0

  name                 = var.restore_drill_role_name
  description          = "GitHub Actions: database restore drill for ${var.apply_environment}"
  assume_role_policy   = local.restore_drill_trust
  max_session_duration = 7200
}

resource "aws_iam_role_policy" "restore_drill" {
  count = var.create_restore_drill_role ? 1 : 0

  name   = "restore-drill"
  role   = aws_iam_role.restore_drill[0].id
  policy = local.restore_drill_policy
}

# ---------------------------------------------------------------------------
# Evidence (read-only)
# ---------------------------------------------------------------------------

locals {
  evidence_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRoleWithWebIdentity"
      Principal = { Federated = local.provider_arn }
      Condition = {
        StringEquals = {
          "${local.oidc_host}:aud"              = "sts.amazonaws.com"
          "${local.oidc_host}:sub"              = "repo:${local.repo}:ref:refs/heads/main"
          "${local.oidc_host}:job_workflow_ref" = "${local.repo}/.github/workflows/${var.evidence_workflow_file}@refs/heads/main"
        }
      }
    }]
  })
}

resource "aws_iam_role" "evidence" {
  count = var.create_evidence_role ? 1 : 0

  name                 = var.evidence_role_name
  description          = "GitHub Actions: read-only configuration evidence"
  assume_role_policy   = local.evidence_trust
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "evidence" {
  count = var.create_evidence_role ? 1 : 0

  role       = aws_iam_role.evidence[0].name
  policy_arn = "arn:${local.partition}:iam::aws:policy/SecurityAudit"
}
