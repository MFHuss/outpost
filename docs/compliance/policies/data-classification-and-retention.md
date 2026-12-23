# Data classification and retention policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-06-11 (six months: retention periods depend on OQ-5).*

## Purpose

Everyone handling Outpost data knows how sensitive it is, how to protect it, and how long to keep it. This page also holds the data inventory the privacy notice will be built from.

## Classification

| Level | What it is | Examples | Handling |
|---|---|---|---|
| **Restricted** | Information whose exposure could put someone at risk or reveal something they chose to keep private | Sensitive interests (culture, faith, identity, language; [ADR 0008](../../adr/0008-identity-tags-and-sensitive-data.md)); a private home address used as an event's place ([ADR 0023](../../adr/0023-private-places.md)); safety reports and who blocked whom; secrets and keys | Application-layer encryption with the field KMS key and a purpose context; reads audit-logged (done for sensitive interests; reads of a private home address are not yet, SOC-APP-26); never in logs, analytics, emails (except the address, to confirmed guests, per ADR 0023), exports to vendors, or non-prod environments; deleted on withdrawal or account deletion |
| **Confidential** | Personal information and internal data not meant to be public | Email address, date of birth, which events someone joined, friends and saves, notifications, push tokens, audit log, payment references, internal configuration | Encrypted at rest (AWS managed keys) and in transit; access through the app's authorisation rules or staff roles with audit; kept out of logs ([how](../logging-events.md#what-stays-out-of-logs)); never in non-prod environments |
| **Internal** | Business information without personal data | Architecture, unpublished plans, metrics without identities, vendor contracts | Shared with people who work on Outpost; contracts and business plans live in the private repository |
| **Public** | Meant to be seen by anyone | Published events and their public area, community pages, public profiles, approved photos, this repository | Moderation rules apply before publishing; anything published can be cached by others |

When data of different levels is combined, the result takes the highest level. Location history (which events a person attended, when) is treated as at least Confidential, and Restricted when combined with sensitive interests.

## Data inventory

Personal information Outpost collects, why, and where it goes. The privacy notice (SOC-ORG-08) is built from this table; a change here needs a matching change there.

| Data | Purpose | Source | Level | Stored in | Shared with |
|---|---|---|---|---|---|
| Email address | Sign-in, transactional email | The person | Confidential | Cognito, RDS. After account deletion, SHA-256 hashes of it survive in block tombstones and in the audit rows of staff lookups by email (see below) | AWS (SES), Google or Apple if used to sign in |
| Sign-in subject (identity provider user id) | Linking a sign-in to the account | Cognito | Confidential | RDS; after account deletion an unsalted SHA-256 hash stays in `removed_identities` so tokens issued before the deletion cannot recreate the account ([`removed-identity.ts`](../../../apps/api/src/identity/removed-identity.ts)). A pseudonym: anyone holding the subject can link it | None |
| Staff user lookups | Accountability for staff searching people | Staff | Restricted | RDS `audit_log` (`admin.user_lookup`): the ids of the accounts found, plus a SHA-256 hash of the email searched for, or the username as typed. Anything containing an email address is stored as a hash | None |
| Name, username, photo, bio | Profile shown to others | The person | Public or Confidential (by setting) | RDS, S3 | AWS. Every photo is sent to Rekognition in the United States (`us-west-2`) to be checked before anyone sees it ([ADR 0063](../../adr/0063-photo-checks-in-another-region.md)) |
| Date of birth | The 18+ gate only ([ADR 0011](../../adr/0011-age-gate-in-the-api.md)) | The person | Confidential | RDS | None |
| Interests (public tags) | Recommendations, Explore | The person | Confidential | RDS | None |
| Sensitive interests | Showing relevant communities, with explicit consent | The person | Restricted | RDS, encrypted | None |
| Events hosted and joined, attendance | Running events; Home feed; "people you met" | The person | Confidential | RDS | Hosts see their guests; other guests per privacy settings |
| Private place address | Telling confirmed guests where to go | The host | Restricted | RDS, encrypted | Confirmed guests, reminder emails (AWS SES) |
| Arrival note on an event (`events.arrival_note`, [ADR 0062](../../adr/0062-your-week-and-plain-look.md)) | Telling people how to find the way in | The host | Restricted, because it can describe a private home. **Exception to the handling rule (as of 2026-12-23):** stored as plain text, without the application-layer encryption a private address has; access is by the same rule as the address, plus staff reading a reported or removed event (audited) | RDS, encrypted at rest only | Whoever is given the exact place |
| Friends, saves, crews, blocks, mutes | The social layer and safety | The person | Confidential (blocks: Restricted) | RDS | None |
| Reports and moderation actions | Safety | Reporters and staff | Restricted | RDS | None |
| Event recap photos ([ADR 0050](../../adr/0050-event-recap-photos.md)) | Remembering an event with the people who were there | The uploader | Confidential (never Public: no CDN address) | RDS `recaps`; files under the private `recaps/` prefix in S3, read through 15-minute signed links | The host team and people who were there; the event's community if the uploader chose it; AWS (sent to Rekognition in the United States, `us-west-2`, to be checked: [ADR 0063](../../adr/0063-photo-checks-in-another-region.md)). Rows deleted with the account and files deleted by the worker right after; storage keeps a deleted file's previous version up to 30 days ("Deleted photo versions" below). Listed in the person's data export, without the image files |
| Who asked for a recap photo to come down | Consent of people in photos | The person in the photo | Restricted | RDS `recap_takedowns`; for instant take-downs also a staff report, linked to its photos through `recap_report_photos` (no person in it) | Staff only; the uploader learns someone asked, never who. In the person's own data export. `recap_takedowns` rows are deleted with the account; the staff report is kept like any other report (reporter included, see "Reports and moderation actions" below) so the take-downs can still be reviewed and undone |
| Copies of a person's own data (when data export is on) | Giving a person their data | The person | Restricted (every copy holds blocks, reports they filed, and optionally private addresses) | Private S3 bucket (AES256, TLS only, no public access), one row in RDS `data_exports` with counts and sizes; deleted by the app when retention ends, and by a lifecycle rule a day later. An exception to the application-layer encryption rule above, recorded in [ADR 0051](../../adr/0051-data-export.md) | The person, through a 60-second link; AWS holds the files |
| Venue requests (host's note, party size, dates, the venue's answer) | Asking a venue to hold the space ([ADR 0049](../../adr/0049-venue-booking-requests.md)) | The host; the venue's answer | Confidential | RDS `vendor_bookings`; the host's note is cleared on account deletion | The venue's contact, by email (the host's email only if they chose to share it). The venue's contact address, the links sent to it and a venue's muted-hosts list are not in a person's data export |
| Push tokens | Notifications | The device | Confidential | RDS | Expo, Apple, Google (delivery) |
| Consent records | Proving consent | The person | Confidential | RDS | None |
| Policy acceptances (terms and privacy notice version, hash of the text, time) | Showing which version a person agreed to ([ADR 0052](../../adr/0052-policy-acceptance-records.md)); empty until a notice is published | The person | Confidential | RDS; deleted with the account (the audit row `policy.accepted` stays). In the person's data export, with their consents | None |
| Audit log copy (action, who, what, time, listed metadata keys) | A copy outside the database ([ADR 0057](../../adr/0057-audit-log-copy-outside-the-database.md)) | Automatic | Confidential | CloudWatch Logs, in the worker log group; retention not decided (OQ-5) | AWS |
| Payment details (M3) | Paying and paying out | The person | Card data: never held by Outpost | Stripe; Outpost keeps references and amounts. After account deletion the provider's id of each saved card stays in its `scheduled_jobs` row (`pay_detach_card`) until the card is detached (see the retention schedule) | Stripe |
| IP address, user agent, request logs | Security, abuse prevention, debugging | Automatic | Confidential | CloudWatch, WAF logs, Vercel logs | AWS, Vercel |
| Waitlist entries (under 18) | Telling under-18s when they can join | The person | Confidential | RDS, with its own consent | None |

## Retention schedule

Periods marked **proposed** wait for OQ-5 ([open questions](../../open-questions.md)) and the privacy notice. "Job" means a housekeeping job enforces it (existing or SOC-APP-13).

| Data | Kept for | Enforced by | Status |
|---|---|---|---|
| Account data after the person deletes their account | Deleted or anonymised at once ([`account.ts`](../../../apps/api/src/identity/account.ts)) | Deletion flow | In place |
| Sensitive interests | Until withdrawn or the account is deleted; then deleted at once | Code | In place |
| Private place address | Until the event is cancelled or the account deleted; **proposed:** 24 hours after the event ends | Job | Proposed |
| Arrival note | Until the event is cancelled or does not go ahead, its private place is replaced, or the host's account is deleted. Kept for staff when they remove the event | Code (`purgePrivatePlaces`, `arrivalNoteAfterEdit`) | In place |
| Outbox and processed-message rows | 90 days | Job | In place |
| Provider id of a deleted account's saved card (`scheduled_jobs`, kind `pay_detach_card`) | Until the card is detached at Stripe, normally within minutes and after at most ten tries over about three days. If the last try fails, the row keeps the id with no end date, an alarm goes off, and a person detaches the card and clears the id ([runbook](../../operations/payments-alarms.md#card-detach-given-up)); no job deletes it | Code ([`cards.ts`](../../../apps/api/src/payments/cards.ts)); by hand after the last try | In place |
| Read notifications | 180 days | Job | In place |
| Unfinished photo uploads | 7 days in S3; rejected ones 1 day | S3 lifecycle and job | In place |
| Photos nothing shows any more (removed, replaced, or left by a deleted draft) | Purged with the change; one a crossing change missed is purged by the hourly job once it is a day old (the day the job already gives an unfinished upload before deleting its row). A photo on content a moderator removed goes at once from every page that shows it | Code and job ([`purge.ts`](../../../apps/api/src/media/purge.ts)) | In place |
| Deleted photo versions | 30 days | S3 lifecycle | In place |
| Event recap photos, removed or old | **Proposed:** a removed photo's file 14 days (30 while a report is open); every photo 12 months after its event. Nothing deletes them on a timer yet; recap uploads never added to an event go after a day | Job | Proposed (OQ-5) |
| Reports and moderation actions after the reported or reporting account is deleted | **Proposed:** 2 years, for repeat-offender checks | Job | Proposed |
| App audit log | **Proposed:** 2 years. Includes staff lookups (email hash and the user ids found), which outlive the account they name until then; nothing deletes them today | Job (SOC-APP-07); not built | Proposed (OQ-5) |
| Audit log copy in CloudWatch Logs | Not decided; today it shares the worker log group's retention (OQ-5) | CloudWatch retention (Terraform); a separate group is not built | Proposed |
| Policy acceptances | Until the account is deleted; then deleted at once (default, OQ-5) | Deletion flow | In place (empty until a notice is published) |
| Audit shipping queue (`audit_log_unshipped`) | Until the row is copied, normally seconds | Audit shipper | In place |
| Removed sign-in hashes (`removed_identities`) | 15 days after the deletion, the longest a token issued before it can still be refreshed (as of 2026-12-16; awaiting confirmation with OQ-5) | Job ([`housekeeping.ts`](../../../apps/api/src/worker/housekeeping.ts)) | In place, period awaiting OQ-5 |
| Financial records (payments, refunds, payouts) | **Proposed:** 6 years after the tax year, pseudonymised after account deletion (CRA requirement UNVERIFIED; confirm with the accountant) | Job | Proposed |
| Application, VPC flow and WAF logs | 90 days in staging and prod; 14 in dev | CloudWatch retention (Terraform) | In place |
| CloudTrail logs | 365 days, locked | S3 Object Lock and lifecycle | In place |
| Database backups | 35 days (point in time); pre-deploy snapshots are kept until deleted by hand, with no end date yet | RDS; manual snapshots from the deploy workflow | Automated backups in place; snapshot retention Open (OQ-5) |
| Breach records | At least 24 months (PIPEDA, UNVERIFIED); keep 36 | Manual | In place (runbook) |
| Evidence bundles and access reviews | 7 years (covers several audit periods) | Private store | Proposed |
| Under-18 waitlist entries | Until the person turns 18 and is notified, or 2 years, whichever is first | Job | Proposed |

## Policy

1. Classify new data when it is designed; add it to the inventory in the same pull request.
2. Handle each level as the table says. Restricted data never reaches dev, staging, laptops, screenshots, tickets or chat.
3. Keep data only as long as the schedule says; delete or anonymise it after, by job where possible.
4. Deletion requests are met within 30 days (UNVERIFIED as a legal deadline; in practice the account deletion flow is immediate); the automated backups age out within 35 days, but manual pre-deploy snapshots keep deleted data until they are deleted by hand (OQ-5).
5. A legal hold (litigation, a regulator's request) pauses deletion for the data it covers, recorded by the Security and Privacy Officer.

## Related

[Backup and restore](backup-and-restore.md); [vendor register](../vendor-register.md); [data model, deletion and retention](../../architecture/data-model.md#deletion-and-retention); control matrix rows C1.1, C1.2, CC6.5, P3.1, P4.1 to P4.3.
