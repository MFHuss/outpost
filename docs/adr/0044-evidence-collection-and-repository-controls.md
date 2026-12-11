# 0044. Evidence collection workflow and repository rules as code

- Status: Proposed (2026-12-11; awaiting Fahad's confirmation)
- Related: [0025](0025-ci-roles-detection-and-database-roles.md), [0040](0040-soc2-readiness-programme.md), [0041](0041-security-scanning-in-ci.md), [0042](0042-log-retention-immutability-and-backups.md)

## Context

A Type II audit samples evidence across the whole period: who had access each quarter, which changes went to prod and how they were approved, what the configuration was, whether backups were tested. Collected by hand, this is the part small teams most often lose. Branch protection and environment reviewers, two of the main change controls, are GitHub settings that do not live in the repository and were never checked (security review, section 1).

## Decision

**Evidence workflow** (`.github/workflows/evidence.yml`), monthly and on demand, in one job:

- `scripts/compliance/collect-github-evidence.sh`: repository settings, rules on `main`, rulesets, branch protection, environments and their reviewers, collaborators, deploy keys, webhooks, Actions settings, open Dependabot alerts, workflow runs on `main`, and merged pull requests with author, reviewers and merger, for the last 90 days.
- `scripts/compliance/collect-aws-evidence.sh` (when `AWS_EVIDENCE_ROLE_ARN` is set): IAM roles, users and the credential report, CloudTrail and GuardDuty status, S3, EBS, RDS, KMS, log groups, alarms, event rules, secrets metadata, ECR, WAF, security groups. It also runs the checks the controls promise (encryption at rest everywhere, backup retention, deletion protection, Object Lock on the trail bucket, key rotation, log retention set, every alarm has an action) and writes pass or FAIL for each.
- The bundle is encrypted with [age](https://age-encryption.org) to the public key in `EVIDENCE_AGE_RECIPIENT`. Once the repository is public, the workflow refuses to upload an unencrypted bundle, because Actions artifacts of a public repository can be downloaded by others. Each month's bundle is downloaded and filed in the evidence store (`docs/compliance/evidence.md`).
- AWS access is a **read-only role** with the AWS managed `SecurityAudit` policy (metadata, no data), assumable only by `evidence.yml` on `main`. Admin-only GitHub endpoints use an optional fine-grained read-only token; without it those items are marked "not collected" rather than failing.
- A dry run of the GitHub collector and shellcheck of all compliance scripts run on every pull request (`security.yml`), so a broken script is caught before the monthly run.

**Repository rules as code.** `.github/rulesets/main-branch.json` and `deploy-tags.json` define the rules; `scripts/github/apply-rulesets.sh` shows the difference against GitHub and applies it with the owner's token (CI never holds an admin token). The evidence workflow checks the rules on `main` each month.

- `main`: no deletion, no force push, changes through pull requests only (squash), review threads resolved, and the CI and security checks required. **Required approvals: 0**, because with one maintainer a required approval cannot be given by anyone else (GitHub does not let authors approve their own pull requests). The compensating controls are the required checks, CODEOWNERS on infrastructure and workflows, the prod environment's required reviewer, and a monthly review of merged changes from the evidence bundle. Raise to 1 when there is a second engineer.
- `deploy-*` tags (restore points): only GitHub Actions may create them, and nobody may move or delete them.
- Path-filtered checks (Terraform) cannot be required, or pull requests that do not touch `infra/` would wait forever; they are enforced by CODEOWNERS review instead.

## Consequences

- The owner must run `apply-rulesets.sh` once (and after each change to the JSON). Rulesets on a private repository need a paid plan (UNVERIFIED); until then or until the repository is public, the JSON documents the intended rules and the evidence check reports them missing.
- The integration ID used for GitHub Actions in the rulesets (15368) is UNVERIFIED; a wrong one shows up as a check that never reports.
- Artifacts expire after 90 days, so filing each bundle is a monthly task in the access review runbook.

## Alternatives considered

- **Terraform's GitHub provider** for rulesets and environments. Proper drift detection, but CI would need an admin token, which is a worse risk than a script the owner runs.
- **A compliance platform** ([0040](0040-soc2-readiness-programme.md)) collects the same evidence continuously. Later.
- **Storing evidence in an S3 bucket with Object Lock.** Stronger tamper evidence; needs a writer role and a bucket. Listed as a gap for when an audit period starts.
