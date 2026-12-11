# account-security

One CloudTrail trail (all regions, log file validation, data events on the Terraform state bucket), a GuardDuty detector, and an SNS email for findings of severity 4 or more. Called by [`bootstrap`](../../bootstrap/) once per account; the CI apply role is explicitly denied the actions that would turn it off. See [ADR 0025](../../../docs/adr/0025-ci-roles-detection-and-database-roles.md).

If the AWS Organization later gets an organization trail and delegated GuardDuty, set `enable_account_security = false` in bootstrap (only one detector per region is allowed, UNVERIFIED).
