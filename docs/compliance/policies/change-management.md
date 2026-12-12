# Change management policy

*Owner: System owner. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Every change to code, infrastructure, configuration or data in production is planned, reviewed, tested, approved and recorded, and can be rolled back.

## Scope

The application code, Terraform, GitHub workflows, database schema and data fixes, Vercel and AWS configuration, vendor configuration (Stripe, Cognito, Expo), and these policies.

## Policy

1. **Through a pull request.** Every change to `main` is a pull request. Nobody pushes to `main`, force-pushes it, or deletes it; the [`main` ruleset](../../../.github/rulesets/main-branch.json) enforces this.
2. **Checks must pass.** Build, unit tests, end-to-end tests against Postgres (as the least-privileged app role), lint, typecheck, copy rules, the OpenAPI check, secret scan, SAST, dependency scan and image scan are required. Terraform changes also run fmt, validate, offline tests, tflint, checkov and a plan against dev.
3. **Review.** Changes to infrastructure, workflows, deploy scripts, the Dockerfile, the compliance scripts and the accepted-risk list need the code owner ([CODEOWNERS](../../../.github/CODEOWNERS)). While there is one maintainer, required approvals are 0 and the compensating control is the monthly review of merged changes ([access review runbook](../runbooks/access-review.md#5-monthly-review-of-merged-changes)). Raise required approvals to 1 when a second engineer joins.
4. **Design decisions** that are hard to reverse get an ADR in `docs/adr/`.
5. **The pull request description** says what changed and why, how it was tested, and answers:
   - Does it change a control in the [control matrix](../control-matrix.md)? If so, the row is updated in the same pull request.
   - Does it add a new kind of personal data, a new vendor or a new place data goes? If so, the [data inventory](data-classification-and-retention.md#data-inventory) and [vendor register](../vendor-register.md) are updated.
   - Does it need a migration? If so, it is backwards compatible (expand first, contract in a later release; the rules are in [data-model.md](../../architecture/data-model.md#migrations-expand-then-contract)).
6. **Deploys** happen only through [`deploy.yml`](../../../.github/workflows/deploy.yml) from `main`, after `ci` passed for that commit. Staging and prod deploys wait for a reviewer in the GitHub environment. Before migrations in staging and prod, the workflow takes an RDS snapshot and a `deploy-<env>-<sha>` git tag (the restore point), which nobody may move or delete ([`deploy-tags` ruleset](../../../.github/rulesets/deploy-tags.json)).
7. **Rollback** is a revert on `main` and a redeploy; a schema rollback is a restore from the restore point ([infra/README.md](../../../infra/README.md#rolling-back)).
8. **Emergency changes** (a console change to stop an attack or outage) are allowed when waiting would cause harm. Within one business day: write what was done and why in an incident record, and bring Terraform back in line with a pull request.
9. **Separation of environments.** dev, staging and prod are separate Terraform roots and, once accounts exist, separate AWS accounts. Production data never goes to dev or staging.
10. **Data fixes** in production are a reviewed SQL script run through a one-off task, never an interactive session, and logged in the incident or change record.

## Evidence

Merged pull requests with checks and merger, deploy runs with approvals, restore-point tags and snapshots, and the rulesets and environment settings, all in the monthly [evidence bundle](../evidence.md).

## Related

[Secure development](secure-development.md); [ADR 0044](../../adr/0044-evidence-collection-and-repository-controls.md); control matrix row CC8.1.
