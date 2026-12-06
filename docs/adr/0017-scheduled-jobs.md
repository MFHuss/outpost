# ADR 0017: Scheduled jobs: a table as the source of truth, one-off EventBridge schedules, a catch-up poller

- **Status:** Proposed (implemented in M2 code; awaiting confirmation)
- **Date:** 2026-09-30
- **Refines:** [ADR 0006](0006-async-and-scheduling.md) and [ADR 0012](0012-workers-on-fargate.md)

## Context

ADR 0006 says EventBridge Scheduler creates one-off schedules per event that drop messages on SQS, mirrored in a `scheduled_jobs` table. M2 is the first milestone with timed work: reminders 24 hours and 2 hours before an event, marking an event completed when it ends, and creating the next dates of a repeating series. Three details were open:
- what happens when a host moves an event after its schedules exist;
- what happens if creating a schedule fails, or a job is due too soon for EventBridge's `at()` expression;
- how jobs run on a developer's machine, with no AWS.

## Decision

- **`scheduled_jobs` is the source of truth.** Each row has a unique `schedule_name` (`<kind>-<event id>`), a `run_at` and a status (`scheduled`, `done`, `cancelled`, `failed`). Editing an event updates its rows in the same transaction as the edit.
- **EventBridge is only a trigger.** A `platform.schedule_sync` outbox message makes the worker create, update or delete a one-off `at()` schedule (UTC) that sends `platform.job_due` to the platform queue. Schedules delete themselves after firing.
- **The job runner checks the row, not the message.** It locks the row, and runs the job only if the row is still `scheduled` and due. A stale trigger (the event was moved later, or cancelled) does nothing.
- **A poller catches what EventBridge misses.** In AWS it runs jobs more than 5 minutes overdue, which covers a failed sync and jobs due within a minute of being scheduled. Locally it is the only trigger and runs jobs as soon as they are due.
- **Repeating events** get their next dates when a series is published or resumed, and each time one of its dates ends, so no recurring schedule is needed. Dates are created 8 weeks ahead, keeping the same local time across daylight-saving changes.
- **Duplicate deliveries are skipped.** The worker records handled message ids in `processed_messages` (purged after 90 days).

## Consequences

- Rescheduling is a database update. EventBridge can lag or fail without a job running at the wrong time.
- Jobs can run up to 5 minutes late if EventBridge fails. That is fine for reminders; payment jobs in M3 must check this again (the hold window and go/no-go have tighter limits).
- Local development and the end-to-end tests exercise the same runner as production.
- One EventBridge schedule per job means about three per event. At MVP volume that is far below the service quota (UNVERIFIED: check the per-account schedule quota before launch).

## Alternatives considered

- **EventBridge only, no table:** fewer moving parts, but rescheduling needs the old schedule's name and there is nothing to query for "what is due".
- **A poller only:** simplest, and portable. It adds a steady database query and gives up the AWS-native scheduling ADR 0006 chose.
- **pg-boss or Graphile Worker:** the fallback ADR 0006 already names.
