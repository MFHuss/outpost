# scheduler

An EventBridge Scheduler schedule group plus the IAM role that schedules assume to send messages to SQS ([ADR 0006](../../../docs/adr/0006-async-and-scheduling.md)).

The worker creates, updates and deletes one-off schedules in this group at runtime, passing `role_arn` as the target role. It needs `scheduler:*Schedule` on `schedule_arn_pattern` and `iam:PassRole` on `role_arn` (granted in the environment module).

The role's trust policy only accepts schedules from this account and this group. It may only `sqs:SendMessage` to the queues passed in.

EventBridge Scheduler was checked as available in ca-west-1 on 2026-09-29.
