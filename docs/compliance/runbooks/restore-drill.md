# Runbook: quarterly restore drill

*Owner: System owner. Policy: [backup and restore](../policies/backup-and-restore.md). Decision: [ADR 0042](../../adr/0042-log-retention-immutability-and-backups.md). When: each quarter (the workflow runs on the 7th of January, April, July and October when `RESTORE_DRILL_ENVIRONMENT` is set), and after any change to backups or the database setup.*

## 1. Run the scripted drill

Run [`restore-drill.yml`](../../../.github/workflows/restore-drill.yml) for the environment (prod once it holds real data; staging before then). It waits for approval in the GitHub environment, then [`restore-drill.sh`](../../../scripts/compliance/restore-drill.sh):

1. reads the source instance's subnet group, parameter group, security groups, class and latest restorable time;
2. restores that point in time to `outpost-<env>-drill-<yyyymmddhhmm>`, not public, single AZ;
3. waits until it is available (up to 90 minutes, so the wait, the data check and the delete all fit inside the role's 2 hour credentials) and records how long that took;
4. checks it is available, encrypted with the same KMS key as the source, not public, running Postgres, and that the source keeps at least 14 days of backups with deletion protection on;
5. runs the data check (below);
6. deletes the drill instance (also if any step fails) and writes `restore-drill.md` and `.json`.

The workflow fails if any check fails, including a data check that did not run, and if the drill instance could not be deleted (the error names the instance; see the last section). Download the artifact.

By hand, with credentials for the restore drill role: `scripts/compliance/restore-drill.sh staging` (`DATA_CHECK=false` skips the data check, and the drill then fails).

## 2. Data check (scripted, SOC-APP-10)

The script runs the migrate task definition once on ECS with `DB_HOST` set to the drill instance and the command `node dist/cli/restore-check.js`. The check compares the newest applied migration with the newest one in the image, fails on a migration that never finished (one rolled back and applied again is fine), and counts the rows of the main tables (never row contents). The report, which anyone can read in a public repository, gets only the schema version and how many tables were readable. The counts stay in the task's CloudWatch log (`/ecs/outpost-<env>-migrate`, line `RESTORE_CHECK_COUNTS`).

By hand: read the counts from that log and compare them with the source's (they should be equal or slightly lower).

## 3. Record

Fill in and file with the artifact:

```
Restore drill: <env>, <date>
Workflow run: <url>
Restore point: <time>     Time to available: <minutes>     RTO target: 4 hours   Met: yes/no
Scripted checks: all pass / failures: ...
Data check: ran / did not run     Schema version matches: yes/no     Counts within expected: yes/no
Problems and tickets:
Signed: <name>
```

A failed drill is a SEV-3 incident ([incident response](../policies/incident-response.md)).

## If the drill instance was not deleted

`aws rds delete-db-instance --db-instance-identifier outpost-<env>-drill-<stamp> --skip-final-snapshot --delete-automated-backups`. The restore drill role can delete only `*-drill-*` instances, so this cannot touch the real database.
