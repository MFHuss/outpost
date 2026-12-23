# Backup and restore policy

*Owner: System owner. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Everything Outpost cannot rebuild from code is backed up, protected from deletion, kept for a set time, and restored successfully at least every quarter.

## What is backed up

| Data | Backup | Retention | Protection | Where set |
|---|---|---|---|---|
| Postgres (all app data) | RDS automated backups with point-in-time recovery | 35 days in staging and prod; 7 in dev | Encrypted with the instance key; deletion protection on; final snapshot on destroy; Terraform refuses less than 14 days outside dev | [`infra/modules/rds`](../../../infra/modules/rds/main.tf), [`envs/prod`](../../../infra/envs/prod/main.tf), [ADR 0042](../../adr/0042-log-retention-immutability-and-backups.md) |
| Postgres before each migration | Manual snapshot `deploy-<env>-<sha12>-<run>` and git tag `deploy-<env>-<sha>` | Until deleted by hand (nothing deletes them: no job, no deploy step); review yearly and keep at least the last 10. How long to keep them is open (OQ-5) | Tags protected by ruleset | [`deploy.yml`](../../../.github/workflows/deploy.yml) |
| Media (photos) | S3 versioning; a deleted or replaced photo stays recoverable as a noncurrent version | Noncurrent versions 30 days; rejected uploads 1 day; unfinished uploads expire after 7 days | Bucket policies, Block Public Access; a photo that was removed or replaced on a profile, event or community, or that went with a deleted draft, is purged (object deleted, CDN invalidated) when nothing else shows it, in the same transaction as the change; if two changes cross, the hourly housekeeping job purges it once nothing shows it and it is over a day old. A photo on content a moderator removed is purged at once from every page that shows it. A purged photo is gone for good after 30 days (before 2026-12-16 only account deletion and moderator removal purged) | [`infra/modules/s3-media`](../../../infra/modules/s3-media/main.tf) |
| Terraform state | S3 versioning, KMS key | Old versions 90 days, newest 20 kept | Bucket guarded from the CI apply role; reads in CloudTrail | [`infra/bootstrap`](../../../infra/bootstrap/main.tf) |
| CloudTrail logs | Object Lock (GOVERNANCE) | 365 days | Cannot be deleted before expiry without bypass permission | [`account-security`](../../../infra/modules/account-security/main.tf) |
| Code, ADRs, policies | Git (every clone) | Forever | `main` ruleset | GitHub |
| Secrets (values) | Not backed up by Outpost: each is re-issuable from its vendor (Stripe, Google, Apple, Expo) | n/a | Secrets Manager recovery window 30 days | [`envs/prod`](../../../infra/envs/prod/main.tf) |
| Cognito users | Not backed up; the app database holds the profile, and users can sign in again with the same email, Google or Apple account after a pool rebuild (UNVERIFIED: user ids change, so a rebuild needs a mapping step) | n/a | Deletion protection on the pool | [`infra/modules/cognito`](../../../infra/modules/cognito/main.tf) |

Not yet: a copy of database backups in a second region and a second account (SOC-INF-01).

## Policy

1. Backups are encrypted and never leave Canadian AWS regions.
2. No backup is ever copied to a laptop or to dev or staging. Restores for testing go to a new instance in the same environment and are deleted afterwards.
3. **Restore drill every quarter** ([runbook](../runbooks/restore-drill.md)): restore the latest restorable time to a throwaway instance with [`restore-drill.yml`](../../../.github/workflows/restore-drill.yml), check it, time it against the RTO, delete it, and file the report. Each drill includes a scripted data check (schema version and row counts, SOC-APP-10).
4. A failed drill is a SEV-3 incident: find out why and fix it before the next deploy.
5. When a person asks for their data to be deleted, it is deleted from the live database at once and ages out of the automated backups (point-in-time recovery) within 35 days. It stays in the manual snapshots taken before each deploy, and in the final snapshot on destroy, until those are deleted by hand; their retention is an open decision (OQ-5), and until it is made no end date can be promised for them. It is not restored from a backup except to recover from an incident, and if that happens the deletion is applied again before the service returns (record it in the incident).

## Related

[Business continuity](business-continuity.md); [restore drill runbook](../runbooks/restore-drill.md); control matrix rows A1.2, A1.3, CC7.5.
