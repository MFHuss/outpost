# 0042. Log retention and immutability, backup floors, and a scripted restore drill

- Status: Proposed (2026-12-11; awaiting Fahad's confirmation)
- Related: [0025](0025-ci-roles-detection-and-database-roles.md), [0040](0040-soc2-readiness-programme.md), [0043](0043-alarms-and-on-call-routing.md)

## Context

An auditor will ask three things about logs and backups: are the security logs kept long enough and protected from being changed, do backups exist for long enough, and has anyone restored one. Before this decision CloudTrail logs were kept 365 days in a versioned bucket that an administrator could still empty; application logs were kept 90 days in staging and prod by convention only; RDS kept 14 days of point-in-time recovery in staging and prod; and no restore had ever been tried. PIPEDA's breach record-keeping rule asks for 24 months of breach records (UNVERIFIED), which is about records of incidents, not raw logs, but the logs are what those records are built from.

## Decision

**Security logs (CloudTrail).**
- Kept 365 days at least (variable validation), in a bucket with **S3 Object Lock in GOVERNANCE mode** and a default retention equal to the log retention. Log file validation stays on.
- GOVERNANCE rather than COMPLIANCE: a person with `s3:BypassGovernanceRetention` can still remove a file in an emergency (for example personal data logged by mistake), and that act is itself logged. COMPLIANCE mode cannot be undone by anyone, root included, and would also lock in the storage cost. Switch to COMPLIANCE before the first Type II period if the auditor prefers it.
- EventBridge rules alert on attempts to turn off or change the controls: stopping or changing the trail, deleting or changing GuardDuty, disabling or scheduling deletion of a KMS key or changing its policy, changing the account's S3 public access block or Object Lock, and root sign-in. They go to the security topic ([0043](0043-alarms-and-on-call-routing.md)). IAM and sign-in events arrive in us-east-1 (UNVERIFIED), so the root sign-in rule only covers sign-ins recorded in the home region; a rule in us-east-1 is a listed gap.

**Account guard rails** (bootstrap): S3 Block Public Access at account level, and EBS encryption by default.

**Application, flow and WAF logs.** Retention is at least 90 days outside dev, enforced by variable validation. Every log group Terraform creates has a retention period; none is left at "never expire".

**Database backups.**
- Staging and prod keep **35 days** of point-in-time recovery (the RDS maximum), up from 14; outside dev anything under 14 is refused at plan time.
- Deletion protection must be on outside dev (validation), and a final snapshot is taken on destroy.
- Manual snapshots taken before each staging or prod deploy remain the restore points for migrations.

**Restore drill.** `scripts/compliance/restore-drill.sh` restores the latest restorable time to a new instance `outpost-<env>-drill-<timestamp>` in the same private subnets, checks that it is available, encrypted with the same key and not public, records how long it took, and deletes it. `.github/workflows/restore-drill.yml` runs it quarterly for the environment named in `RESTORE_DRILL_ENVIRONMENT`, inside the GitHub environment (so prod needs approval), with a dedicated role that can only create and delete `*-drill-*` instances. The first drill of each quarter adds a manual data check until a scripted one exists (SOC-APP-10).

**Recovery targets** (prod; staging is held to the same so drills are realistic):

| Scenario | RPO | RTO |
|---|---|---|
| Bad migration or data corruption | 5 minutes (PITR; UNVERIFIED as to the RDS log upload interval) | 4 hours |
| Database instance or AZ failure (single AZ) | 5 minutes | 4 hours |
| Loss of the region | 24 hours, once backups are copied to ca-central-1 (gap) | 72 hours |
| Compromised AWS account | 24 hours, once copies live in a separate account (gap) | 72 hours |

## Consequences

- Turning Object Lock on is a bucket-creation setting: an account bootstrapped before this change would need its trail bucket replaced (none exists yet).
- Longer retention costs a little more storage (UNVERIFIED, cents to a few dollars a month at this size).
- The quarterly drill creates and deletes an instance, costing a few hours of instance time each quarter.
- Region loss and account compromise are not yet covered; both are listed in `docs/compliance/gaps.md` with the work needed.

## Alternatives considered

- **AWS Backup with Vault Lock and cross-account copies.** The stronger answer to ransomware and account compromise, and the likely next step. Deferred because it needs a second account and an Organization, neither of which exists yet.
- **CloudTrail Lake.** Queryable and immutable, but priced per GB ingested and scanned (UNVERIFIED); S3 with Object Lock is enough until someone needs to query the trail often.
- **Multi-AZ RDS in prod now.** Lowers RTO for an AZ failure to minutes, roughly doubling the database cost. Left as a launch decision (security review INF-15).
