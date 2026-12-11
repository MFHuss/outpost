# SOC 2 control matrix

*As of 2026-12-11. Owner: Fahad. Review: whenever a control changes, and in full every six months (next 2027-06-11).*

One row per Trust Services Criterion in scope. The criterion text is paraphrased, not quoted; the AICPA's wording and points of focus are the reference (UNVERIFIED as to the current revision). Paths are relative to the repository root.

**Status:**
- **Met:** designed and implemented in this repository (or inherited from a vendor's audited controls). Not yet operated, because nothing is deployed.
- **Partial:** some of it is built; the rest is a ticket in [gaps.md](gaps.md).
- **Gap:** nothing meaningful yet; a ticket in [gaps.md](gaps.md).

**Evidence** is what an auditor would sample. "Evidence bundle" means the monthly output of [`.github/workflows/evidence.yml`](../../.github/workflows/evidence.yml), described in [evidence.md](evidence.md).

## Summary

| Section | Met | Partial | Gap |
|---|---|---|---|
| CC1 Control environment | 0 | 4 | 1 |
| CC2 Communication and information | 1 | 2 | 0 |
| CC3 Risk assessment | 3 | 1 | 0 |
| CC4 Monitoring activities | 1 | 1 | 0 |
| CC5 Control activities | 2 | 1 | 0 |
| CC6 Logical and physical access | 3 | 5 | 0 |
| CC7 System operations | 0 | 5 | 0 |
| CC8 Change management | 0 | 1 | 0 |
| CC9 Risk mitigation | 0 | 2 | 0 |
| A1 Availability | 0 | 3 | 0 |
| C1 Confidentiality | 1 | 1 | 0 |
| P1 to P8 Privacy | 3 | 10 | 5 |
| **Total (56)** | **14** | **36** | **6** |

## CC1. Control environment

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC1.1 | The organisation shows commitment to integrity and ethical values | Acceptable use and information security policies set expected conduct for anyone with access; the product's safety rules (18+, blocks, moderation) are written down and enforced in code | [policies/acceptable-use.md](policies/acceptable-use.md), [policies/information-security.md](policies/information-security.md), [docs/product/vision.md](../product/vision.md) | Approved policies; signed acknowledgements from each person with access | Partial: policies not yet approved or acknowledged (SOC-ORG-01) |
| CC1.2 | A board or equivalent oversees internal control independently of management | None: one founder runs and oversees everything | | Minutes of a periodic security and privacy review with an outside adviser | Gap (SOC-ORG-04) |
| CC1.3 | Structures, reporting lines and authority are defined | Roles (Security and Privacy Officer, system owner, engineer, contractor) and what each may approve are set in the information security policy; CODEOWNERS makes the owner approve changes to infrastructure and workflows | [policies/information-security.md](policies/information-security.md#roles), [.github/CODEOWNERS](../../.github/CODEOWNERS) | Org chart or role list; CODEOWNERS history | Partial: roles held by one person (SOC-ORG-01) |
| CC1.4 | The organisation attracts, develops and keeps competent people | Secure development policy requires yearly secure coding and privacy training and a background check for anyone with prod access | [policies/secure-development.md](policies/secure-development.md#training), [policies/access-control.md](policies/access-control.md#joiners) | Training completion records; background check records (kept privately) | Partial: no records yet (SOC-ORG-05) |
| CC1.5 | People are held accountable for their control responsibilities | Every policy has an owner and review date; each recurring control (access review, restore drill, evidence filing) names who does it and leaves a record | [policies/README.md](policies/README.md), [evidence.md](evidence.md) | Policy review log; completed review records | Partial: not yet operated |

## CC2. Communication and information

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC2.1 | Relevant, quality information supports internal control | This matrix; automated checks of encryption, retention, alarms, branch rules and environment reviewers; alarms on service health and on changes to the security controls | [scripts/compliance/](../../scripts/compliance/), [infra/modules/environment/alarms.tf](../../infra/modules/environment/alarms.tf), [infra/modules/account-security/main.tf](../../infra/modules/account-security/main.tf) | Evidence bundle `checks.tsv` each month | Met |
| CC2.2 | Objectives and responsibilities are communicated internally | Policies, ADRs and runbooks live in the repository every contributor works in; the README and AGENTS.md point to them | [policies/](policies/README.md), [docs/adr/](../adr/README.md), [AGENTS.md](../../AGENTS.md) | Policy acknowledgements; onboarding checklist | Partial: no acknowledgements (SOC-ORG-01) |
| CC2.3 | The organisation communicates with outside parties about matters affecting internal control | A security contact and disclosure process; vendor obligations in the vendor policy. Not yet: a published privacy notice with a privacy contact, and a status page | [SECURITY.md](../../SECURITY.md), [policies/vendor-management.md](policies/vendor-management.md) | Published privacy notice and security page; record of reports received | Partial (SOC-ORG-08, SOC-INF-06) |

## CC3. Risk assessment

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC3.1 | Objectives are clear enough to identify risks against them | Security, availability, confidentiality and privacy objectives are stated in the information security policy and ADR 0040, with recovery targets | [policies/information-security.md](policies/information-security.md#objectives), [ADR 0040](../adr/0040-soc2-readiness-programme.md), [ADR 0042](../adr/0042-log-retention-immutability-and-backups.md) | Approved policy | Met |
| CC3.2 | Risks are identified and analysed | A risk register scored by likelihood and impact, built from the December 2026 security review and threat model; reviewed yearly and on major change | [risk-register.md](risk-register.md), [policies/risk-assessment.md](policies/risk-assessment.md), [docs/security/review-2026-12.md](../security/review-2026-12.md) | Dated risk register with owner sign-off | Met |
| CC3.3 | Fraud risk is considered | The register covers account takeover, fake events and hosts, payment fraud and staff misuse. Payment fraud controls depend on M3 (Stripe Radar, payout holds, [ADR 0014](../adr/0014-host-payout-timing.md)) | [risk-register.md](risk-register.md) | Register entries; fraud review after M3 | Partial (SOC-APP-17) |
| CC3.4 | Changes that could affect controls are identified and assessed | Every significant change gets an ADR; the change management policy asks each pull request whether it touches a control and the matrix | [policies/change-management.md](policies/change-management.md), [docs/adr/](../adr/README.md) | ADR history; pull requests that updated this matrix | Met |

## CC4. Monitoring activities

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC4.1 | Controls are evaluated, continuously and separately | Continuous: CI scans on every change and weekly; monthly evidence checks. Periodic: quarterly access review and restore drill; a yearly security review (first done December 2026). No independent evaluation yet | [.github/workflows/security.yml](../../.github/workflows/security.yml), [.github/workflows/evidence.yml](../../.github/workflows/evidence.yml), [.github/workflows/restore-drill.yml](../../.github/workflows/restore-drill.yml), [docs/security/review-2026-12.md](../security/review-2026-12.md) | Scan history; evidence bundles; access review and drill records; readiness assessment report | Partial: not yet operated; outside assessment pending (SOC-ORG-10) |
| CC4.2 | Deficiencies are reported to those who can fix them, in time | Failed checks warn in the evidence run; scan failures block merges; gaps become numbered tickets; alarms page the owner | [gaps.md](gaps.md), [policies/logging-and-monitoring.md](policies/logging-and-monitoring.md) | Ticket history from finding to fix | Met |

## CC5. Control activities

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC5.1 | Control activities are chosen to bring risks down to acceptable levels | Each risk in the register points to the controls that treat it; this matrix maps controls to criteria | [risk-register.md](risk-register.md), this file | Register and matrix | Met |
| CC5.2 | General controls over technology are chosen and developed | Infrastructure only through Terraform with scoped CI roles; checkov and tflint on every infrastructure change; pinned actions; immutable image tags | [infra/](../../infra/README.md), [.github/workflows/terraform.yml](../../.github/workflows/terraform.yml), [infra/.checkov.yaml](../../infra/.checkov.yaml), [infra/modules/github-oidc/](../../infra/modules/github-oidc/README.md) | Terraform plans and apply logs; checkov results | Met |
| CC5.3 | Policies set expectations and procedures put them into action | The policy set with runbooks for the recurring and emergency procedures | [policies/](policies/README.md), [runbooks/](runbooks/) | Approved policies; completed runbook records | Partial: drafts (SOC-ORG-01) |

## CC6. Logical and physical access

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC6.1 | Logical access software, infrastructure and architecture protect information assets | App: Cognito sign-in; a global deny-by-default guard; roles checked against the database on every request; field encryption of sensitive interests and private places with KMS and per-purpose context. Infrastructure: database in private subnets; security groups per service; task roles under a permissions boundary; CI through GitHub OIDC with no long-lived keys | [apps/api/src/auth/auth.guard.ts](../../apps/api/src/auth/auth.guard.ts), [apps/api/src/moderation/roles.guard.ts](../../apps/api/src/moderation/roles.guard.ts), [apps/api/src/privacy/field-cipher.ts](../../apps/api/src/privacy/field-cipher.ts), [infra/modules/environment/kms.tf](../../infra/modules/environment/kms.tf), [infra/modules/github-oidc/boundary.tf](../../infra/modules/github-oidc/boundary.tf) | Code and Terraform; IAM role list and trust policies (evidence bundle); route authorization review | Met |
| CC6.2 | People are registered and authorised before access is issued, and removed when no longer needed | Customers sign up through Cognito and pass the 18+ gate. Staff roles are granted only with a CLI that writes an audit row. AWS access is through IAM Identity Center groups on a written request; GitHub access by invitation. Joiner and leaver steps are in the access control policy | [apps/api/src/cli/grant-role.ts](../../apps/api/src/cli/grant-role.ts), [policies/access-control.md](policies/access-control.md#joiners) | Access requests and approvals; audit rows for role grants; leaver checklist records | Partial: Identity Center not set up (SOC-ORG-03) |
| CC6.3 | Access follows least privilege and roles, and is reviewed | Scoped CI roles; app, read-only and migration database roles; staff roles (moderator, admin); quarterly access review across AWS, GitHub, Vercel, Stripe, Expo, Google and app staff roles. Staff MFA is not enforced yet | [infra/modules/github-oidc/apply-policy.tf](../../infra/modules/github-oidc/apply-policy.tf), [scripts/deploy/ensure-app-role.sql](../../scripts/deploy/ensure-app-role.sql), [runbooks/access-review.md](runbooks/access-review.md), [scripts/compliance/staff-roles.sql](../../scripts/compliance/staff-roles.sql) | Signed quarterly access reviews; IAM credential report and collaborator list (evidence bundle) | Partial (SOC-APP-04, SOC-ORG-03) |
| CC6.4 | Physical access to facilities and media is restricted | Outpost has no office or servers. Data centres are AWS, Vercel, GitHub and Stripe, whose physical controls are covered by their own SOC 2 reports (carved out). Laptops: full-disk encryption and screen lock under the acceptable use policy | [vendor-register.md](vendor-register.md), [policies/acceptable-use.md](policies/acceptable-use.md#devices) | Vendor SOC 2 reports reviewed yearly; device check records | Met (inherited; device checks per SOC-ORG-05) |
| CC6.5 | Data and assets are disposed of securely when no longer needed | Account deletion purges or anonymises a user's data with a test that every table is covered; sensitive interests are hard-deleted when consent is withdrawn; uploads expire from S3; public photos are purged with the account; KMS keys have deletion windows. Retention periods for what deletion keeps are not decided | [apps/api/src/identity/account.ts](../../apps/api/src/identity/account.ts), [apps/api/src/worker/housekeeping.ts](../../apps/api/src/worker/housekeeping.ts), [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md) | Deletion test results; housekeeping job logs; retention schedule | Partial (OQ-5, SOC-APP-13) |
| CC6.6 | Logical access is restricted at the boundary against outside threats | HTTPS required outside dev; WAF on the load balancer in staging and prod; database never public; API rate limits keyed by user then IP; web CSP and HSTS; S3 Block Public Access on every bucket and at account level | [infra/modules/alb/](../../infra/modules/alb/README.md), [infra/modules/waf/](../../infra/modules/waf/README.md), [apps/api/src/auth/throttle.ts](../../apps/api/src/auth/throttle.ts), [apps/web/src/lib/csp.ts](../../apps/web/src/lib/csp.ts) | Terraform; WAF and security group configuration (evidence bundle); response headers | Met |
| CC6.7 | Data in transit is protected and its movement restricted | TLS at the load balancer, Postgres refuses non-TLS connections, S3 bucket policies deny plain HTTP, HSTS on the web. The migration task does not yet verify the database certificate | [infra/modules/rds/main.tf](../../infra/modules/rds/main.tf), [infra/modules/s3-media/main.tf](../../infra/modules/s3-media/main.tf) | Terraform; TLS scan of public endpoints | Partial (SOC-APP-14) |
| CC6.8 | Unauthorised or malicious software is prevented or detected | Dependency, image and code scanning on every change and weekly; SBOMs; Dependabot; GuardDuty; actions pinned to commit SHAs; immutable image tags; gitleaks. No known HIGH or CRITICAL finding with a fix is accepted (the 56 from the first scan were cleared 2026-12-11; `.trivyignore.yaml` is empty). Base image pinned by digest ([ADR 0046](../adr/0046-base-images-pinned-by-digest.md)) | [.github/workflows/security.yml](../../.github/workflows/security.yml), [.trivyignore.yaml](../../.trivyignore.yaml), [.github/dependabot.yml](../../.github/dependabot.yml), [ADR 0041](../adr/0041-security-scanning-in-ci.md) | Scan results and SBOMs per build; Dependabot alert list (evidence bundle) | Met |

## CC7. System operations

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC7.1 | Configuration changes and new vulnerabilities are detected | Terraform plan on each infrastructure pull request; checkov; weekly vulnerability scans; alerts when CloudTrail, GuardDuty, KMS keys or the S3 public access block are changed. No AWS Config recorder yet | [.github/workflows/terraform.yml](../../.github/workflows/terraform.yml), [infra/modules/account-security/main.tf](../../infra/modules/account-security/main.tf) | Plan output; scan history; tamper alert test | Partial (SOC-INF-03) |
| CC7.2 | Components are monitored for anomalies that could mean an attack, error or failure | GuardDuty; CloudTrail with log file validation; VPC flow logs; WAF logs; alarms on 5xx, latency, healthy hosts, app error logs, database resources and dead-letter queues; append-only audit log in the app. Alerts go by email until an on-call tool is chosen | [infra/modules/environment/alarms.tf](../../infra/modules/environment/alarms.tf), [infra/modules/network/flow-logs.tf](../../infra/modules/network/flow-logs.tf), [infra/modules/queues/main.tf](../../infra/modules/queues/main.tf), [ADR 0043](../adr/0043-alarms-and-on-call-routing.md) | Alarm list and states (evidence bundle); GuardDuty findings history | Partial (SOC-ORG-07, SOC-APP-08) |
| CC7.3 | Security events are evaluated to decide whether they are incidents | The incident response policy defines severities and triage; GuardDuty medium and above and every tamper alert are triaged within one business day | [policies/incident-response.md](policies/incident-response.md#triage) | Triage log entries | Partial: not yet operated |
| CC7.4 | Incidents are responded to with a defined programme | Incident response policy and breach notification runbook (PIPEDA and Alberta PIPA, UNVERIFIED), with roles, steps, templates and a breach record | [policies/incident-response.md](policies/incident-response.md), [runbooks/breach-notification.md](runbooks/breach-notification.md) | Incident records; yearly tabletop exercise record | Partial (SOC-ORG-07) |
| CC7.5 | The organisation recovers from incidents | Recovery targets; restore points before every staging and prod deploy; 35-day point-in-time recovery; scripted restore drill; rollback by redeploy | [policies/business-continuity.md](policies/business-continuity.md), [.github/workflows/deploy.yml](../../.github/workflows/deploy.yml), [scripts/compliance/restore-drill.sh](../../scripts/compliance/restore-drill.sh) | Restore drill reports; post-incident reviews | Partial: drill never run; one region (SOC-INF-01) |

## CC8. Change management

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC8.1 | Changes to infrastructure, data, software and procedures are authorised, designed, tested, approved and implemented in a controlled way | Every change through a pull request with required checks (build, tests, end-to-end against Postgres, lint, secret scan, SAST, dependency and image scans); CODEOWNERS on infrastructure and workflows; deploys only from `main` by one workflow; staging and prod deploys wait for a reviewer in the GitHub environment; a database snapshot and git tag before each staging or prod migration; ADRs for design decisions. The rules exist as JSON but are not applied, and the environments do not exist yet | [policies/change-management.md](policies/change-management.md), [.github/rulesets/](../../.github/rulesets/), [scripts/github/apply-rulesets.sh](../../scripts/github/apply-rulesets.sh), [.github/workflows/ci.yml](../../.github/workflows/ci.yml), [.github/workflows/deploy.yml](../../.github/workflows/deploy.yml), [ADR 0044](../adr/0044-evidence-collection-and-repository-controls.md) | Merged pull requests with checks and merger (evidence bundle); rulesets and environment reviewers (evidence bundle); deploy runs with approvals; restore-point tags | Partial (SOC-ORG-02) |

## CC9. Risk mitigation

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| CC9.1 | Risks from business disruption are mitigated | Business continuity plan with recovery targets; infrastructure reproducible from Terraform; one region with a planned copy to a second Canadian region. No cyber insurance yet | [policies/business-continuity.md](policies/business-continuity.md) | Approved plan; drill records; insurance certificate | Partial (SOC-INF-01, SOC-ORG-09) |
| CC9.2 | Risks from vendors and business partners are assessed and managed | Vendor policy with tiers; register of every vendor that touches data, with region, data shared and assurance report; yearly review | [policies/vendor-management.md](policies/vendor-management.md), [vendor-register.md](vendor-register.md) | Register with review dates; collected SOC reports; signed data processing terms | Partial (SOC-ORG-06) |

## A1. Availability

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| A1.1 | Capacity is monitored and managed to meet objectives | Database storage autoscaling with an alarm on free storage; CPU and memory alarms; API latency and healthy-host alarms; load tests for the busiest paths. Task counts are set by hand, without autoscaling | [infra/modules/rds/main.tf](../../infra/modules/rds/main.tf), [infra/modules/environment/alarms.tf](../../infra/modules/environment/alarms.tf), [load-tests/](../../load-tests/README.md) | Alarm history; load test results; capacity review notes | Partial (SOC-INF-05) |
| A1.2 | Environmental protections, backups and recovery infrastructure are in place | AWS facilities (inherited); 35 days of point-in-time recovery; deletion protection and final snapshots enforced outside dev; manual snapshots before migrations; Terraform state versioned and encrypted. Single-AZ database; no copy outside the region | [infra/modules/rds/main.tf](../../infra/modules/rds/main.tf), [infra/envs/prod/main.tf](../../infra/envs/prod/main.tf), [infra/bootstrap/main.tf](../../infra/bootstrap/main.tf), [policies/backup-and-restore.md](policies/backup-and-restore.md) | RDS backup settings (evidence bundle); snapshot list | Partial (SOC-INF-01, SOC-INF-02) |
| A1.3 | Recovery plans are tested | Quarterly restore drill workflow with a timed report; yearly continuity tabletop | [.github/workflows/restore-drill.yml](../../.github/workflows/restore-drill.yml), [runbooks/restore-drill.md](runbooks/restore-drill.md) | Drill reports | Partial: never run; data check manual (SOC-APP-10) |

## C1. Confidentiality

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| C1.1 | Confidential information is identified and protected | Data classification with four levels and handling rules; restricted data (sensitive interests, private addresses) encrypted at the application layer with a dedicated KMS key and audit-logged on read; everything encrypted at rest | [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md), [infra/modules/environment/kms.tf](../../infra/modules/environment/kms.tf), [apps/api/src/privacy/sensitive-interests.ts](../../apps/api/src/privacy/sensitive-interests.ts) | Encryption checks (evidence bundle); audit rows for sensitive reads | Met |
| C1.2 | Confidential information is disposed of when no longer needed | Deletion on account deletion and consent withdrawal; housekeeping purges; retention schedule proposed, awaiting decision | [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md#retention-schedule) | Purge job logs; retention schedule | Partial (OQ-5, SOC-APP-13) |

## P1 to P8. Privacy

PIPEDA's ten fair information principles and Alberta PIPA map onto these rows; the mapping is in the right-hand column of each policy where it applies (UNVERIFIED as legal analysis).

| ID | Criterion (paraphrased) | How Outpost meets it | Implemented in | Evidence | Status |
|---|---|---|---|---|---|
| P1.1 | People are told how their personal information is collected, used, kept, disclosed and disposed of | No published privacy notice yet. The facts it needs are in the data classification policy and the vendor register | [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md#data-inventory), [vendor-register.md](vendor-register.md) | Published, versioned privacy notice | Gap (SOC-ORG-08, SOC-APP-19) |
| P2.1 | Choices and consent are communicated and recorded | Consent records with policy version, time and withdrawal for sensitive interests and marketing email. Acceptance of the terms and privacy notice at sign-up is not recorded | [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma) (`Consent`) | Consent rows; sign-up flow showing the notice | Partial (SOC-APP-06) |
| P3.1 | Collection is limited to what the stated purposes need | Each field in the data inventory has a purpose; date of birth is used only for the 18+ gate; location is coarse unless a person chooses an address | [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md#data-inventory), [docs/architecture/data-model.md](../architecture/data-model.md) | Data inventory reviewed yearly | Partial: inventory not yet tied to a published notice |
| P3.2 | Explicit consent is obtained for sensitive information | Sensitive interests (culture, faith, identity, language) need explicit consent, are encrypted, audit-logged on read and hard-deleted on withdrawal | [apps/api/src/privacy/sensitive-interests.ts](../../apps/api/src/privacy/sensitive-interests.ts), [ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md) | Consent rows; end-to-end tests | Met |
| P4.1 | Personal information is used only for the stated purposes | Data inventory purposes; no advertising or sale of data; staff lookups are audit-logged | [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md), [apps/api/src/moderation/moderation.service.ts](../../apps/api/src/moderation/moderation.service.ts) | Audit log sample of staff lookups | Partial (SOC-ORG-08) |
| P4.2 | Personal information is kept only as long as needed | Purges for outbox, processed messages and read notifications; uploads expire; retention periods for kept records open | [apps/api/src/worker/housekeeping.ts](../../apps/api/src/worker/housekeeping.ts), [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md#retention-schedule) | Retention schedule; purge logs | Partial (OQ-5, SOC-APP-13) |
| P4.3 | Personal information is disposed of securely | Account deletion and consent withdrawal hard-delete; media purged with CDN invalidation; backups age out after 35 days | [apps/api/src/identity/account.ts](../../apps/api/src/identity/account.ts) | Deletion tests; purge logs | Partial (SOC-APP-13) |
| P5.1 | People can access their personal information | No self-service export; requests would be handled by hand | | Export feature; request log with response times (PIPEDA: 30 days, UNVERIFIED) | Gap (SOC-APP-05) |
| P5.2 | People can correct their personal information | Profile, interests and settings are editable in the app; no process yet for data people cannot edit themselves | [apps/web/src/app/(app)/you/settings/](<../../apps/web/src/app/(app)/you/settings/page.tsx>) | Request log | Partial (SOC-APP-05) |
| P6.1 | Personal information is disclosed to third parties only for stated purposes, with consent | Vendors receive only what their function needs (vendor register); no sale or sharing for advertising. Not yet stated in a notice | [vendor-register.md](vendor-register.md) | Register; privacy notice | Partial (SOC-ORG-08) |
| P6.2 | Authorised disclosures are recorded | Staff lookups and moderation actions write audit rows. Requests from police or courts follow the incident response policy and are logged in the private disclosure log | [policies/incident-response.md](policies/incident-response.md#requests-for-data-from-authorities) | Disclosure log | Partial: process not yet used |
| P6.3 | Unauthorised disclosures (breaches) are recorded | Breach record kept for at least 24 months for every breach, whether reported or not (PIPEDA; UNVERIFIED) | [runbooks/breach-notification.md](runbooks/breach-notification.md#breach-record) | Breach record | Met |
| P6.4 | Third parties that receive personal information agree to protect it | Data processing terms not yet accepted or filed for each vendor | [policies/vendor-management.md](policies/vendor-management.md) | Signed or accepted DPAs per vendor | Gap (SOC-ORG-06) |
| P6.5 | Third parties tell Outpost about breaches of its data | Relied on vendor terms; checked when terms are filed | [vendor-register.md](vendor-register.md) | DPA clauses on breach notice | Partial (SOC-ORG-06) |
| P6.6 | Affected people (and regulators) are told about breaches | Breach runbook with the real risk of significant harm test, notices to the Privacy Commissioner of Canada and the Alberta Commissioner, and a notice template for people | [runbooks/breach-notification.md](runbooks/breach-notification.md) | Notifications sent; breach record | Met |
| P6.7 | People can get an account of how their information was used and disclosed | Not built; part of the data export | | Export includes disclosures and vendors | Gap (SOC-APP-05) |
| P7.1 | Personal information is accurate, complete and relevant | People maintain their own profile; stale data is purged on deletion | [policies/data-classification-and-retention.md](policies/data-classification-and-retention.md) | Correction requests handled | Partial (SOC-APP-05) |
| P8.1 | Privacy inquiries, complaints and disputes are handled | No published privacy contact or complaint process yet | [policies/incident-response.md](policies/incident-response.md) | Privacy inbox log; responses | Gap (SOC-ORG-08) |
