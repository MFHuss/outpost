# Business continuity and disaster recovery policy

*Owner: System owner. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Outpost keeps working, or comes back within set times, after an outage, a data loss, a lost account or the loss of the person who runs it.

## Scope

The production service (API, worker, database, media, sign-in, web and mobile apps) and the accounts and knowledge needed to run it.

## Recovery targets

Set in [ADR 0042](../../adr/0042-log-retention-immutability-and-backups.md). RPO is how much recent data could be lost; RTO is how long until the service is back.

| Scenario | RPO | RTO | How |
|---|---|---|---|
| Bad deploy (code) | 0 | 1 hour | Revert on `main` and redeploy; the ECS circuit breaker rolls back a failing release on its own |
| Bad migration or data corruption | 5 minutes (UNVERIFIED) | 4 hours | Restore the pre-deploy snapshot or a point in time to a new instance; point the environment at it ([backup and restore](backup-and-restore.md)) |
| Database instance or AZ failure | 5 minutes | 4 hours (minutes once Multi-AZ, SOC-INF-02) | Point-in-time restore to a new instance in another AZ |
| ECS task or AZ failure | 0 | Minutes | ECS replaces tasks across AZs |
| Vercel outage | 0 | Vercel's recovery; mobile apps keep working against the API | Status updates; consider a static fallback page |
| Loss of the AWS region | 24 hours (once SOC-INF-01 is done; until then, not recoverable from AWS backups) | 72 hours | Rebuild with Terraform in `ca-central-1` from copied backups |
| Compromised or closed AWS account | 24 hours (once SOC-INF-01 is done) | 72 hours | Rebuild in a new account from backups held in a separate account |
| Loss of GitHub | 0 for code (every clone is a copy) | 1 day | Push a clone to a new remote; workflows need re-pointing |
| Owner unavailable | n/a | n/a | See "People" below |

Targets are for prod. Staging is held to the same settings so drills are realistic.

## Policy

1. **Infrastructure is reproducible** from Terraform in this repository plus the values in the private store (tfvars and secret values). A new environment can be built from an empty account with [infra/README.md](../../../infra/README.md).
2. **Backups** follow the [backup and restore policy](backup-and-restore.md): 35 days of point-in-time recovery, restore points before migrations, versioned media and state.
3. **Recovery is tested:** a restore drill every quarter, and a continuity tabletop each year covering a region loss and an owner-unavailable scenario.
4. **Dependencies are known:** the [vendor register](../vendor-register.md) lists each vendor and what breaks without it.
5. **Communications:** during an outage longer than 30 minutes, post a status update (status page once SOC-INF-06 exists; social channels until then).

## People

With one person running everything, the biggest continuity risk is that person being unavailable. Mitigations:

- An emergency access envelope: break-glass credentials (AWS root, GitHub, domain registrar, password manager recovery) held so a trusted named person can reach them, kept with the owner's other private records. Its use alerts the owner.
- This repository's runbooks are written so another engineer can operate the system.
- Before travel without connectivity: scale nothing down, check alarms route somewhere watched, and accept the gap in writing if no cover exists.

## Related

[Backup and restore](backup-and-restore.md); [incident response](incident-response.md); [restore drill runbook](../runbooks/restore-drill.md); control matrix rows CC7.5, CC9.1, A1.2, A1.3.
