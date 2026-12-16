# Evidence: what is produced, when, and where it is kept

*As of 2026-12-11. Owner: Fahad. Decision record: [ADR 0044](../adr/0044-evidence-collection-and-repository-controls.md).*

An auditor tests a control by sampling its evidence across the audit period. This page lists each kind of evidence, what produces it, how often, and where it lives. Most of it is produced by automation; the rest is a short record written by a person, using the runbooks.

## Automated

| Evidence | Produced by | When | Kept where | Controls |
|---|---|---|---|---|
| Build, test, lint and end-to-end results for every change | [`ci.yml`](../../.github/workflows/ci.yml) | Every pull request and push to `main` | GitHub Actions history (90 days for logs, UNVERIFIED) and the monthly bundle's `workflow-runs.json` | CC8.1 |
| SAST, dependency and image scan results | [`security.yml`](../../.github/workflows/security.yml) | Every pull request, push to `main`, and Mondays | Job logs; `semgrep` artifact (30 days) | CC6.8, CC7.1 |
| SBOMs (CycloneDX) of the source and the API image | `security.yml` | Same | Artifacts `sbom-source-<sha>` and `sbom-api-image-<sha>` (90 days); copy the prod release's SBOMs into the evidence store at each prod deploy | CC6.8, CC8.1 |
| Accepted vulnerabilities with reasons and expiry | [`.trivyignore.yaml`](../../.trivyignore.yaml) | On change | Git history | CC6.8 |
| Terraform plan and policy scan for infrastructure changes | [`terraform.yml`](../../.github/workflows/terraform.yml) | Pull requests touching `infra/` | Job logs | CC5.2, CC8.1 |
| Deploy record: who approved, which commit, restore point | [`deploy.yml`](../../.github/workflows/deploy.yml) | Each deploy | Actions history; `deploy-<env>-<sha>` git tags; RDS snapshot tags | CC8.1, CC7.5 |
| Monthly evidence bundle (below) | [`evidence.yml`](../../.github/workflows/evidence.yml) | 1st of each month and on demand | Encrypted artifact (90 days), then the evidence store | Many |
| Restore drill report | [`restore-drill.yml`](../../.github/workflows/restore-drill.yml) | Quarterly and on demand | Artifact (90 days), then the evidence store | A1.3, CC7.5 |
| CloudTrail logs | Account trail ([`account-security`](../../infra/modules/account-security/main.tf)) | Continuous | S3 with Object Lock, 365 days | CC7.2 |
| GuardDuty findings, alarms and tamper alerts | GuardDuty, CloudWatch, EventBridge | Continuous | SNS email and on-call tool; CloudWatch alarm history (14 days, UNVERIFIED) | CC7.2, CC7.3 |
| App audit log (staff actions, sensitive reads, role grants) | API (`audit_log` table) | Continuous | Database (2 years proposed); copy to logs per SOC-APP-07 | CC7.2, P6.2 |

### The monthly evidence bundle

[`collect-github-evidence.sh`](../../scripts/compliance/collect-github-evidence.sh) and [`collect-aws-evidence.sh`](../../scripts/compliance/collect-aws-evidence.sh) write:

- `github/`: repository settings, rules on `main`, rulesets, branch protection, environments and their reviewers, collaborators and their permissions, deploy keys, webhooks (URLs truncated), Actions permissions, open Dependabot alerts, workflow runs on `main` and merged pull requests (author, reviewers, merger) for the last 90 days, and copies of CODEOWNERS, Dependabot config and the rulesets at that commit;
- `aws-<env>/`: IAM roles and their trust policies, users and the credential report, Identity Center instance, CloudTrail and GuardDuty status, account S3 public access block, EBS default encryption, RDS instances and manual snapshots, buckets (encryption, public access block, versioning, Object Lock), customer managed KMS keys and rotation, log groups and retention, alarms and actions, SNS subscriptions (protocols only), EventBridge rules, secrets metadata (names and rotation, never values), ECR repositories, WAF, security groups and Cognito pools;
- `checks.tsv` and `summary.md`: one line per control check (pass, FAIL, info, or "not collected").

The bundle is encrypted to `EVIDENCE_AGE_RECIPIENT`. To read one: `age -d -i <private key file> evidence-<run>.tar.gz.age | tar -xz`.

## Recorded by a person

| Evidence | How | When | Template |
|---|---|---|---|
| Access review, signed | [runbooks/access-review.md](runbooks/access-review.md) | Quarterly | In the runbook |
| Review of merged changes (compensates for no second approver) | Same runbook, step 5 | Monthly, with the evidence bundle | In the runbook |
| Restore drill data check | [runbooks/restore-drill.md](runbooks/restore-drill.md) | Each drill (scripted, SOC-APP-10) | In the drill report |
| Incident and breach records | [runbooks/breach-notification.md](runbooks/breach-notification.md#breach-record) | Each incident; kept 24 months at least | In the runbook |
| Risk register review | [risk-register.md](risk-register.md) | Yearly and on major change | The register itself (git history) |
| Policy approvals and reviews | [policies/README.md](policies/README.md) | Yearly | The index table (git history) |
| Vendor reviews | [vendor-register.md](vendor-register.md) | Yearly per vendor | The register |
| Training, background checks, policy acknowledgements | Private records | On joining and yearly | Private repository |

## The evidence store

Until a dedicated bucket exists (SOC-INF-07), evidence that is not already in git goes into a private store that only the owner can read (for now, the private companion repository). Never into this public repository: the bundles contain account IDs, collaborator names and configuration detail.

File each month, within the first week:

1. The evidence bundle (still encrypted).
2. Any drill report from that month.
3. The signed access review (quarterly months).
4. The prod release SBOMs from any prod deploy that month.
5. A one-line note of anything that failed and the ticket raised.
