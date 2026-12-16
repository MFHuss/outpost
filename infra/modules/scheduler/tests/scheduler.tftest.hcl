# Offline test with a mocked AWS provider.
#
#   cd infra/modules/scheduler && terraform init && terraform test

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = {
      region = "ca-west-1"
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  mock_resource "aws_scheduler_schedule_group" {
    defaults = {
      arn = "arn:aws:scheduler:ca-west-1:123456789012:schedule-group/outpost-test"
    }
  }

  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/outpost-test-scheduler"
    }
  }
}

variables {
  name              = "outpost-test"
  target_queue_arns = ["arn:aws:sqs:ca-west-1:123456789012:outpost-test-platform"]
}

# B007: Scheduler presents the schedule group ARN as aws:SourceArn. A
# schedule/<group>/* pattern never matches, so the role could not be assumed.
run "trust_policy_names_the_schedule_group" {
  command = apply # the group ARN is only known after apply

  assert {
    condition = (
      jsondecode(aws_iam_role.this.assume_role_policy).Statement[0].Condition.StringEquals["aws:SourceArn"]
      == "arn:aws:scheduler:ca-west-1:123456789012:schedule-group/outpost-test"
    )
    error_message = "aws:SourceArn must be the schedule group ARN (schedule-group/<name>), not a schedule ARN pattern."
  }

  assert {
    condition     = !strcontains(aws_iam_role.this.assume_role_policy, ":schedule/")
    error_message = "The trust policy must not be scoped to schedule ARNs or a name prefix."
  }
}
