# Data classification and retention policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-06-11 (six months: retention periods depend on OQ-5).*

## Purpose

Everyone handling Outpost data knows how sensitive it is, how to protect it, and how long to keep it. This page also holds the data inventory the privacy notice will be built from.

## Classification

| Level | What it is | Examples | Handling |
|---|---|---|---|
| **Restricted** | Information whose exposure could put someone at risk or reveal something they chose to keep private | Sensitive interests (culture, faith, identity, language; [ADR 0008](../../adr/0008-identity-tags-and-sensitive-data.md)); a private home address used as an event's place ([ADR 0023](../../adr/0023-private-places.md)); safety reports and who blocked whom; secrets and keys | Application-layer encryption with the field KMS key and a purpose context; every read audit-logged; never in logs, analytics, emails (except the address, to confirmed guests, per ADR 0023), exports to vendors, or non-prod environments; deleted on withdrawal or account deletion |
| **Confidential** | Personal information and internal data not meant to be public | Email address, date of birth, which events someone joined, friends and saves, notifications, push tokens, audit log, payment references, internal configuration | Encrypted at rest (AWS managed keys) and in transit; access through the app's authorisation rules or staff roles with audit; kept out of logs ([how](../logging-events.md#what-stays-out-of-logs)); never in non-prod environments |
| **Internal** | Business information without personal data | Architecture, unpublished plans, metrics without identities, vendor contracts | Shared with people who work on Outpost; contracts and business plans live in the private repository |
| **Public** | Meant to be seen by anyone | Published events and their public area, community pages, public profiles, approved photos, this repository | Moderation rules apply before publishing; anything published can be cached by others |

When data of different levels is combined, the result takes the highest level. Location history (which events a person attended, when) is treated as at least Confidential, and Restricted when combined with sensitive interests.

## Data inventory

Personal information Outpost collects, why, and where it goes. The privacy notice (SOC-ORG-08) is built from this table; a change here needs a matching change there.

| Data | Purpose | Source | Level | Stored in | Shared with |
|---|---|---|---|---|---|
| Email address | Sign-in, transactional email | The person | Confidential | Cognito, RDS; only a SHA-256 hash survives account deletion, for block tombstones | AWS (SES), Google or Apple if used to sign in |
| Name, username, photo, bio | Profile shown to others | The person | Public or Confidential (by setting) | RDS, S3 | AWS (Rekognition moderates photos) |
| Date of birth | The 18+ gate only ([ADR 0011](../../adr/0011-age-gate-in-the-api.md)) | The person | Confidential | RDS | None |
| Interests (public tags) | Recommendations, Explore | The person | Confidential | RDS | None |
| Sensitive interests | Showing relevant communities, with explicit consent | The person | Restricted | RDS, encrypted | None |
| Events hosted and joined, attendance | Running events; Home feed; "people you met" | The person | Confidential | RDS | Hosts see their guests; other guests per privacy settings |
| Private place address | Telling confirmed guests where to go | The host | Restricted | RDS, encrypted | Confirmed guests, reminder emails (AWS SES) |
| Friends, saves, crews, blocks, mutes | The social layer and safety | The person | Confidential (blocks: Restricted) | RDS | None |
| Reports and moderation actions | Safety | Reporters and staff | Restricted | RDS | None |
| Push tokens | Notifications | The device | Confidential | RDS | Expo, Apple, Google (delivery) |
| Consent records | Proving consent | The person | Confidential | RDS | None |
| Policy acceptances (terms and privacy notice version, hash of the text, time) | Showing which version a person agreed to ([ADR 0052](../../adr/0052-policy-acceptance-records.md)); empty until a notice is published | The person | Confidential | RDS; deleted with the account (the audit row `policy.accepted` stays) | None |
| Audit log copy (action, who, what, time, listed metadata keys) | A copy outside the database ([ADR 0057](../../adr/0057-audit-log-copy-outside-the-database.md)) | Automatic | Confidential | CloudWatch Logs, in the worker log group; retention not decided (OQ-5) | AWS |
| Payment details (M3) | Paying and paying out | The person | Card data: never held by Outpost | Stripe; Outpost keeps references and amounts | Stripe |
| IP address, user agent, request logs | Security, abuse prevention, debugging | Automatic | Confidential | CloudWatch, WAF logs, Vercel logs | AWS, Vercel |
| Waitlist entries (under 18) | Telling under-18s when they can join | The person | Confidential | RDS, with its own consent | None |

## Retention schedule

Periods marked **proposed** wait for OQ-5 ([open questions](../../open-questions.md)) and the privacy notice. "Job" means a housekeeping job enforces it (existing or SOC-APP-13).

| Data | Kept for | Enforced by | Status |
|---|---|---|---|
| Account data after the person deletes their account | Deleted or anonymised at once ([`account.ts`](../../../apps/api/src/identity/account.ts)) | Deletion flow | In place |
| Sensitive interests | Until withdrawn or the account is deleted; then deleted at once | Code | In place |
| Private place address | Until the event is cancelled or the account deleted; **proposed:** 24 hours after the event ends | Job | Proposed |
| Outbox and processed-message rows | 90 days | Job | In place |
| Read notifications | 180 days | Job | In place |
| Unfinished photo uploads | 7 days in S3; rejected ones 1 day | S3 lifecycle and job | In place |
| Deleted photo versions | 30 days | S3 lifecycle | In place |
| Reports and moderation actions after the reported or reporting account is deleted | **Proposed:** 2 years, for repeat-offender checks | Job | Proposed |
| App audit log | **Proposed:** 2 years | Job (SOC-APP-07); not built | Proposed |
| Audit log copy in CloudWatch Logs | Not decided; today it shares the worker log group's retention (OQ-5) | CloudWatch retention (Terraform); a separate group is not built | Proposed |
| Policy acceptances | Until the account is deleted; then deleted at once (default, OQ-5) | Deletion flow | In place (empty until a notice is published) |
| Audit shipping queue (`audit_log_unshipped`) | Until the row is copied, normally seconds | Audit shipper | In place |
| Financial records (payments, refunds, payouts) | **Proposed:** 6 years after the tax year, pseudonymised after account deletion (CRA requirement UNVERIFIED; confirm with the accountant) | Job | Proposed |
| Application, VPC flow and WAF logs | 90 days in staging and prod; 14 in dev | CloudWatch retention (Terraform) | In place |
| CloudTrail logs | 365 days, locked | S3 Object Lock and lifecycle | In place |
| Database backups | 35 days (point in time); pre-deploy snapshots until reviewed | RDS | In place |
| Breach records | At least 24 months (PIPEDA, UNVERIFIED); keep 36 | Manual | In place (runbook) |
| Evidence bundles and access reviews | 7 years (covers several audit periods) | Private store | Proposed |
| Under-18 waitlist entries | Until the person turns 18 and is notified, or 2 years, whichever is first | Job | Proposed |

## Policy

1. Classify new data when it is designed; add it to the inventory in the same pull request.
2. Handle each level as the table says. Restricted data never reaches dev, staging, laptops, screenshots, tickets or chat.
3. Keep data only as long as the schedule says; delete or anonymise it after, by job where possible.
4. Deletion requests are met within 30 days (UNVERIFIED as a legal deadline; in practice the account deletion flow is immediate); backups age out within 35 days.
5. A legal hold (litigation, a regulator's request) pauses deletion for the data it covers, recorded by the Security and Privacy Officer.

## Related

[Backup and restore](backup-and-restore.md); [vendor register](../vendor-register.md); [data model, deletion and retention](../../architecture/data-model.md#deletion-and-retention); control matrix rows C1.1, C1.2, CC6.5, P3.1, P4.1 to P4.3.
