# ADR 0057: Audit log copy outside the database, and TRUNCATE refused

- **Status:** Proposed
- **Date:** 2026-12-16
- **Relates to:** SOC-APP-07 in [gaps.md](../compliance/gaps.md), security review API-16, [ADR 0025](0025-ci-roles-detection-and-database-roles.md) (database roles), [ADR 0031](0031-payments-ledger.md) (ledger), OQ-5 (retention).

## Context

`audit_log` refuses UPDATE and DELETE through a row trigger, and the app role has no UPDATE, DELETE or TRUNCATE on it. But TRUNCATE fires no row triggers, so the master user could empty it, and the log lives only in the database it audits. The payments ledger has the same gap.

## Decision

- **TRUNCATE refused.** `BEFORE TRUNCATE` statement triggers on `audit_log`, `ledger_transactions` and `ledger_entries` call the existing functions, which raise unconditionally.
- **Queue.** An `AFTER INSERT` trigger on `audit_log` puts each new row's id in `audit_log_unshipped` (no foreign key, so the append-only table gains no dependent lock). The migration backfills existing rows. The trigger runs with the caller's rights; the app role gets INSERT and DELETE through the default privileges in `scripts/deploy/ensure-app-role.sql`.
- **Shipper.** `apps/api/src/worker/audit-shipper.ts` runs in every worker task. Every 5 seconds, or at once after a full batch of 100, it takes the oldest queued rows with `FOR UPDATE OF q SKIP LOCKED`, writes each to the sink and deletes them from the queue, in one transaction. A sink that throws rolls the batch back. Delivery is at least once; readers de-duplicate on `auditId`.
- **Sink.** The default writes one pino info line `{event: 'audit', auditId, at, action, actorId, subjectType, subjectId, meta}`, which goes to CloudWatch Logs with the other worker output. If the log level hides info lines the shipper does not start (it would delete rows whose lines were never written), and outside `APP_ENV=local` it says so once at error level.
- **What leaves.** `meta` is an allow-list per action in `worker/audit-meta.ts`. Free text (`reason`, `q`), the email hash of a staff lookup, and the id of a second person named in a moderation entry (`suspendedUserId`, `stillSuspendedUserId`) stay in the database. Anything unlisted is dropped and the line carries `metaDropped: true`. A unit test (`audit-meta.spec.ts`, 2026-12-22) reads the source, finds every place in `apps/api/src` that writes an audit row, also through a helper, and fails when its action is missing from the list, when it cannot work out the action, or when the list names an action nothing writes. It checks actions, not metadata keys: a new key on a listed action is dropped until someone adds it.
- **Stale warning.** The shipper warns when the oldest queued row is over 10 minutes old, at most once per 10 minutes. Backfilled rows are queued with the time of their audit row, so they are old from the start: while full batches keep going out the check is skipped, and it warns only if draining the backlog takes over 10 minutes. Rows another worker is shipping at that moment are not counted.

## Consequences

- A copy of every audit row exists outside the database, under the log group's own retention. Keeping that group apart from the general worker logs, and its retention period, are not decided (OQ-5); no retention is built here.
- Nothing purges `audit_log` by age yet. SOC-APP-07 stays open for that.
- A worker started with `LOG_LEVEL` above info lets the queue grow until it is fixed; nothing is lost.
- **Migration locks.** `CREATE TRIGGER` takes a SHARE ROW EXCLUSIVE lock on `audit_log`, `ledger_transactions` and `ledger_entries`, and the migration sets no `lock_timeout`; the backfill runs in the same migration. That is fine while nothing is deployed. On a database with traffic it would block writes to those tables until it finished, so set a `lock_timeout` and run it in a quiet period.
- **The queue can be emptied by the app role.** The app role can delete rows from `audit_log_unshipped`, so whoever controls the app could stop rows being copied to the logs. The audit rows themselves stay protected. Known limit; the copy is a second record, not a tamper-proof one.
- Not a `SECURITY_EVENTS` entry; documented in its own section of [logging-events.md](../compliance/logging-events.md).

## Alternatives

- **Writing to the log from the API in the same request.** Lost if the process dies after the commit; the queue makes the copy durable.
- **Logical replication or a CDC tool to a write-once store.** Stronger, but more infrastructure than the stage needs; revisit with OQ-5.
- **A foreign key from the queue to `audit_log`.** Would make inserts into the queue take a lock on the append-only table; rejected.
