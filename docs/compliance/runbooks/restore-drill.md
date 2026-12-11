# Runbook: quarterly restore drill

*Owner: System owner. Policy: [backup and restore](../policies/backup-and-restore.md). Decision: [ADR 0042](../../adr/0042-log-retention-immutability-and-backups.md). When: each quarter (the workflow runs on the 7th of January, April, July and October when `RESTORE_DRILL_ENVIRONMENT` is set), and after any change to backups or the database setup.*

## 1. Run the scripted drill

Run [`restore-drill.yml`](../../../.github/workflows/restore-drill.yml) for the environment (prod once it holds real data; staging before then). It waits for approval in the GitHub environment, then [`restore-drill.sh`](../../../scripts/compliance/restore-drill.sh):

1. reads the source instance's subnet group, parameter group, security groups, class and latest restorable time;
2. restores that point in time to `outpost-<env>-drill-<yyyymmddhhmm>`, not public, single AZ;
3. waits until it is available (up to 2 hours) and records how long that took;
4. checks it is available, encrypted with the same KMS key as the source, not public, running Postgres, and that the source keeps at least 14 days of backups with deletion protection on;
5. deletes the drill instance (also if any step fails) and writes `restore-drill.md` and `.json`.

The workflow fails if any check fails. Download the artifact.

By hand, with credentials for the restore drill role: `scripts/compliance/restore-drill.sh staging`.

## 2. Data check (manual until SOC-APP-10)

Once a quarter, before the drill instance is deleted (set `MAX_WAIT_SECONDS` and add a pause, or run the steps by hand with the same commands):

1. Run a one-off ECS task with the migrate task definition, overriding `DB_HOST` to the drill instance's address and the command to `node -e` a short script that prints `SELECT max(finished_at) FROM _prisma_migrations` and row counts for `users`, `events`, `participations` and `audit_log`. Never print row contents.
2. Compare with the same counts from the source (they should be equal or slightly lower).
3. Delete the drill instance.

## 3. Record

Fill in and file with the artifact:

```
Restore drill: <env>, <date>
Workflow run: <url>
Restore point: <time>     Time to available: <minutes>     RTO target: 4 hours   Met: yes/no
Scripted checks: all pass / failures: ...
Data check: done / not this quarter     Schema version matches: yes/no     Counts within expected: yes/no
Problems and tickets:
Signed: <name>
```

A failed drill is a SEV-3 incident ([incident response](../policies/incident-response.md)).

## If the drill instance was not deleted

`aws rds delete-db-instance --db-instance-identifier outpost-<env>-drill-<stamp> --skip-final-snapshot --delete-automated-backups`. The restore drill role can delete only `*-drill-*` instances, so this cannot touch the real database.
