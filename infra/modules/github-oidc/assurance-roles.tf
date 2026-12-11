# Roles that produce audit evidence rather than change the environment.
#
# - restore drill (ADR 0042): restores the environment's database to a new,
#   throwaway instance, checks it, and deletes it. Assumable only by
#   restore-drill.yml on main, inside the GitHub environment, so a prod drill
#   waits for the same approval as a prod deploy.
# - evidence (ADR 0044): the AWS managed SecurityAudit policy, which reads
#   configuration and metadata but no data. Assumable only by evidence.yml
#   running on main (schedule or manual run).

locals {
  restore_drill_role_arn = "${local.account_arn}:role/${var.restore_drill_role_name}"
  evidence_role_arn      = "${local.account_arn}:role/${var.evidence_role_name}"

  rds_arn = "arn:${local.partition}:rds:${local.region}:${local.account}"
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
