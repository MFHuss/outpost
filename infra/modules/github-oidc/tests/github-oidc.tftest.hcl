# Offline tests with a mocked AWS provider.
#   cd infra/modules/github-oidc && terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_region" {
    defaults = {
      region = "ca-west-1"
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
    }
  }

  mock_resource "aws_iam_policy" {
    defaults = {
      arn = "arn:aws:iam::123456789012:policy/mock"
    }
  }
}

variables {
  github_owner      = "example-owner"
  github_repo       = "example-repo"
  apply_environment = "prod"
  apply_role_name   = "outpost-prod-github-apply"
  plan_role_name    = "outpost-prod-github-plan"
  state_bucket_arn  = "arn:aws:s3:::outpost-tfstate-123456789012-ca-west-1"
  state_kms_key_arn = "arn:aws:kms:ca-west-1:123456789012:key/00000000-0000-0000-0000-000000000000"
}

run "apply_role_is_scoped" {
  command = apply

  assert {
    condition     = jsondecode(aws_iam_role.apply.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:job_workflow_ref"] == "example-owner/example-repo/.github/workflows/deploy.yml@refs/heads/main"
    error_message = "The apply role must trust only deploy.yml on main."
  }

  assert {
    condition     = jsondecode(aws_iam_role.apply.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:example-owner/example-repo:environment:prod"
    error_message = "The apply role must trust only its GitHub environment."
  }

  assert {
    condition     = length(aws_iam_role_policy_attachment.apply_extra) == 0 && length(aws_iam_policy.apply) == 3
    error_message = "By default only the three scoped policies are attached."
  }

  # IAM limits a managed policy to 6,144 characters, not counting whitespace.
  assert {
    condition     = alltrue([for p in concat(values(local.apply_policies), [local.boundary_policy]) : length(p) <= 6144])
    error_message = "A managed policy is over the 6,144 character limit."
  }

  assert {
    condition = alltrue(flatten([
      for p in values(local.apply_policies) : [
        for s in jsondecode(p).Statement : [for a in flatten([s.Action]) : !contains(["*", "iam:*"], a)]
      ]
    ]))
    error_message = "The apply policies must not allow * or iam:*."
  }

  assert {
    condition = alltrue([
      for s in jsondecode(local.apply_iam).Statement :
      try(s.Condition.StringEquals["iam:PermissionsBoundary"], "") == "arn:aws:iam::123456789012:policy/outpost-prod-workload-boundary"
      if length(setintersection(flatten([s.Action]), ["iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy"])) > 0
    ])
    error_message = "Creating roles or granting them permissions must require the boundary."
  }

  # B093: the boundary caps what the task roles can be granted, so it must
  # allow s3:ListBucket on the media buckets as well.
  assert {
    condition = anytrue([
      for s in jsondecode(local.boundary_policy).Statement : contains(flatten([s.Action]), "s3:ListBucket") && s.Effect == "Allow"
    ])
    error_message = "The boundary must allow s3:ListBucket on the media bucket."
  }

  assert {
    condition = alltrue([
      for a in ["iam:CreateUser", "iam:CreateAccessKey", "iam:CreateOpenIDConnectProvider", "iam:CreatePolicyVersion", "cloudtrail:StopLogging"] :
      anytrue([for s in jsondecode(local.apply_guard).Statement : s.Effect == "Deny" && contains(flatten([s.Action]), a)])
    ])
    error_message = "The guard must deny new identities, policy changes and turning off the audit trail."
  }

  assert {
    condition = alltrue([
      for arn in [
        "arn:aws:s3:::outpost-prod-trail-123456789012/*",
        "arn:aws:sns:ca-west-1:123456789012:outpost-prod-security-alerts",
      ] :
      anytrue([for s in jsondecode(local.apply_guard).Statement : s.Effect == "Deny" && contains(flatten([s.Resource]), arn)])
    ])
    error_message = "The guard must deny the CloudTrail log bucket and the security alerts topic."
  }

  assert {
    condition     = length(aws_iam_role.plan) == 0 && output.plan_role_arn == null
    error_message = "There must be no plan role unless asked for."
  }
}

run "plan_role_when_asked" {
  command = apply

  variables {
    apply_environment = "dev"
    create_plan_role  = true
  }

  assert {
    condition     = length(aws_iam_role.plan) == 1 && jsondecode(aws_iam_role.plan[0].assume_role_policy).Statement[0].Condition.StringLike["token.actions.githubusercontent.com:job_workflow_ref"] == "example-owner/example-repo/.github/workflows/terraform.yml@*"
    error_message = "The plan role must be limited to terraform.yml."
  }
}

run "assurance_roles_are_scoped" {
  command = apply

  variables {
    create_restore_drill_role = true
    restore_drill_role_name   = "outpost-prod-github-restore-drill"
    create_evidence_role      = true
    evidence_role_name        = "outpost-prod-github-evidence"
  }

  assert {
    condition     = jsondecode(aws_iam_role.restore_drill[0].assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:job_workflow_ref"] == "example-owner/example-repo/.github/workflows/restore-drill.yml@refs/heads/main"
    error_message = "The restore drill role must trust only restore-drill.yml on main."
  }

  assert {
    condition     = jsondecode(aws_iam_role.restore_drill[0].assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:example-owner/example-repo:environment:prod"
    error_message = "The restore drill role must need the GitHub environment (and its reviewers)."
  }

  assert {
    condition     = one([for s in jsondecode(aws_iam_role_policy.restore_drill[0].policy).Statement : s.Resource if s.Sid == "DeleteDrillInstanceOnly"]) == "arn:aws:rds:ca-west-1:123456789012:db:outpost-prod-drill-*"
    error_message = "The restore drill role may delete drill instances only."
  }

  assert {
    condition = one([for s in jsondecode(aws_iam_role_policy.restore_drill[0].policy).Statement : s if s.Sid == "RunDataCheckTask"]) == {
      Sid       = "RunDataCheckTask"
      Effect    = "Allow"
      Action    = ["ecs:RunTask"]
      Resource  = "arn:aws:ecs:ca-west-1:123456789012:task-definition/outpost-prod-migrate:*"
      Condition = { ArnEquals = { "ecs:cluster" = "arn:aws:ecs:ca-west-1:123456789012:cluster/outpost-prod" } }
    }
    error_message = "The data check may run only the migrate task definition, only in the environment's cluster."
  }

  assert {
    condition = one([for s in jsondecode(aws_iam_role_policy.restore_drill[0].policy).Statement : s if s.Sid == "PassDataCheckTaskRoles"]) == {
      Sid       = "PassDataCheckTaskRoles"
      Effect    = "Allow"
      Action    = ["iam:PassRole"]
      Resource  = ["arn:aws:iam::123456789012:role/outpost-prod-migrate-execution", "arn:aws:iam::123456789012:role/outpost-prod-migrate-task"]
      Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } }
    }
    error_message = "The restore drill role may pass only the migrate task's two roles, and only to ECS tasks."
  }

  assert {
    condition = alltrue([
      for a in flatten([for s in jsondecode(aws_iam_role_policy.restore_drill[0].policy).Statement : s.Action]) :
      !startswith(a, "secretsmanager:") && !strcontains(a, "*")
    ])
    error_message = "The restore drill role must not read secrets itself, and must not use action wildcards."
  }

  assert {
    condition     = aws_iam_role_policy_attachment.evidence[0].policy_arn == "arn:aws:iam::aws:policy/SecurityAudit"
    error_message = "The evidence role must be read-only (SecurityAudit)."
  }

  assert {
    condition     = jsondecode(aws_iam_role.evidence[0].assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:job_workflow_ref"] == "example-owner/example-repo/.github/workflows/evidence.yml@refs/heads/main"
    error_message = "The evidence role must trust only evidence.yml on main."
  }
}
