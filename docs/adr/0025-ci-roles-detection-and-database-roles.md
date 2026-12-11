# 0025. Scoped CI roles, account detection, perimeter and database roles

- Status: Accepted (Fahad accepted the proposals on 2026-12-11)
- Related: [0001](0001-aws-and-terraform.md), [0008](0008-identity-tags-and-sensitive-data.md), [0012](0012-workers-on-fargate.md), [0013](0013-sign-in-methods-at-launch.md), [0022](0022-app-database-role-with-iam-auth.md), [0023](0023-private-places.md)

## Context

The [security review](../security/review-2026-12.md) found that the CI apply role was `AdministratorAccess` with a partial guard, staging and prod could run over plain HTTP, nothing recorded or watched the AWS account, and any IAM administrator could decrypt private interests. Nothing is deployed yet, so these can be changed without a migration.

## Decision

**CI roles.**
- The apply role gets three scoped managed policies listing what `modules/environment` and `deploy.yml` need, plus explicit denies on new identities, managed policy changes, the CI roles, the state bucket and key, and turning off CloudTrail or GuardDuty.
- Every role Terraform creates carries a permissions boundary, `outpost-<env>-workload-boundary`, and the apply role can only create or grant permissions to roles that carry it. Bootstrap, run by a person, owns the boundary.
- The apply role trusts only `deploy.yml` on `main` (`job_workflow_ref`) inside its GitHub environment.
- Only dev gets a plan role, limited to `terraform.yml`.
- GitHub Actions are pinned to commit SHAs (Dependabot proposes bumps) and the Vercel CLI to an exact version.

**HTTPS.** Outside dev, Terraform refuses to plan without a certificate and API domain, or with plain-HTTP web, CORS or sign-in URLs.

**Detection.** Bootstrap creates a CloudTrail trail (with data events on the state bucket) and GuardDuty in each account, with findings emailed. VPC Flow Logs are on. Terraform state uses its own KMS key. AWS Config and Security Hub are left out for cost until there is someone to act on them.

**WAF.** On by default in staging and prod, with a SQL injection rule group and logging (authorization and cookie headers redacted). Off in dev. CloudFront has no WAF: it serves only static, moderated images.

**Field encryption key.** An explicit key policy: the account can manage the key but not use it. The API task role may encrypt and decrypt private interests and private places; the worker may only decrypt private places (reminder emails). An administrator can still rewrite the policy, which CloudTrail records. RDS keeps the AWS managed key.

**Identity provider secrets stay in Terraform state.** The AWS provider has no way to pass them to Cognito without storing them (UNVERIFIED for a future provider version). State is KMS encrypted, access to it is recorded, and only dev has a plan role.

**Cognito.**
- MFA stays off. Sign-in at launch is passwordless ([0013](0013-sign-in-methods-at-launch.md)), and Cognito MFA does not combine well with passwordless first factors (UNVERIFIED). Revisit if passwords are ever offered.
- Threat protection stays off: it needs the Plus tier, billed per active user. A `threat_protection_mode` variable turns it on.
- `PASSWORD` stays an allowed first factor because Cognito requires it (UNVERIFIED); the minimum length goes from 12 to 14.
- Refresh tokens last 14 days instead of 30.

**Staging matches prod** in backups, recovery windows and log retention.

**Database roles.** The migrate task now also creates `outpost_readonly` (SELECT only) and `outpost_migrate` (may create objects; no login). The app role loses UPDATE, DELETE and TRUNCATE on `audit_log`. Migrations still run as the master user. Moving them to `outpost_migrate` needs: a login for it with an IAM token or its own secret in the migrate task (the image cannot mint tokens today), a one-time `ALTER ... OWNER TO` for existing tables, and a master-run step for extensions.

## Consequences

- A compromised deploy can still change or delete the environment's resources, including its data, but cannot create users or keys, create a role more powerful than the app, or switch off the audit trail.
- The key policy stops direct use of the field key only. Whoever can run ECS tasks and pass the app roles (the apply role, any account administrator) can run a command as the API task role and decrypt through it. CloudTrail records the task launch.
- The policies have never met AWS. Expect `AccessDenied` on the first apply and deploy; the fix is to add the action and re-apply bootstrap.
- A new AWS permission for a task needs two edits: the task policy and the boundary.
- If GitHub does not put `job_workflow_ref` in the token for ordinary jobs (UNVERIFIED), no workflow can assume the roles until the condition is changed.
- Added monthly cost, roughly (UNVERIFIED): WAF US$10 per environment where on, GuardDuty a few dollars, the state key US$1, flow and WAF logs by volume.
- The `GRANT outpost_migrate TO current_user` step is tested against plain Postgres, not RDS (UNVERIFIED). Separately, whether the RDS master user, as creator of `rds_iam` member roles, can still use password sign-in is UNVERIFIED; check it on the first deploy.

## Alternatives

- **Keep `AdministratorAccess` with more denies.** Deny lists miss things; the review found several.
- **AWS Control Tower or organization-wide trail and GuardDuty.** Better once there are several accounts. `enable_account_security = false` hands over to them.
- **A customized OIDC `sub` claim** instead of `job_workflow_ref`. Needs a repository API setting and changes the subject for every workflow.
- **Switch migrations to the new role now.** Cannot be tested without RDS and would risk the first deploy.
