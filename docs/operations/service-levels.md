# Service levels

*Written 2026-12-22. **Every number on this page is Proposed.** Nothing is deployed, so none has been measured. Set them properly after the first month of real traffic on prod, and change the alarm thresholds to match.*

A few promises matter to the people using Outpost. This page names them, says how each would be measured with the metrics and alarms that already exist, and says where nothing measures it yet. Alarm definitions are in `infra/modules/environment/alarms.tf` and `infra/modules/queues`; where alarms go is [ADR 0043](../adr/0043-alarms-and-on-call-routing.md).

## The four that matter

| # | Promise, in the person's words | Proposed objective, over 28 days |
|---|---|---|
| 1 | "When I press Join, I get an answer, and it is the right one." | 99.5% of join requests answer without a server error; 95% within 2 seconds. Capacity is never exceeded (a correctness rule, not a percentage) |
| 2 | "The event page opens." | 99.5% of event page requests to the API answer without a server error; 95% within 500 ms |
| 3 | "My card is charged when you said, or not at all." | 99% of holds due at a go/no-go time are captured or released within 30 minutes of it; 100% within 24 hours. Nobody is charged for an event that did not happen |
| 4 | "I hear about it in time." | 99% of notifications are handed to the email or push provider within 5 minutes of the change that caused them |

Why these numbers: 99.5% over 28 days allows about 3.4 hours of failure, which one person on call can meet with a single-AZ database in the first months. The 2 second join figure follows the measured cost of the capacity lock (p95 1.29 s with 200 simultaneous joins, [load-tests/README.md](../../load-tests/README.md)); the 500 ms page figure is twice the load test's first-guess threshold, to leave room for the network.

## How each is measured today

### 1. Joining

- **Signal that exists:** the API writes one log line per request with the status code and the time taken, to `/ecs/outpost-<env>-api`. A Logs Insights query over the join routes gives both ratios. The load balancer's `HTTPCode_Target_5XX_Count` and `TargetResponseTime` cover all routes together.
- **Alarms that stand in for it:** `<env>-api-5xx` (10 or more server errors in 5 minutes), `<env>-api-p95-latency` (p95 over 2 seconds for 15 minutes), `<env>-api-no-healthy-hosts`, `<env>-api-errors`.
- **Correctness:** the join capacity race is covered by a load test ([load-tests/README.md](../../load-tests/README.md)), not by a production signal.
- **Gap:** no per-route metric or alarm. A join route failing while the rest of the API is healthy would show only in `<env>-api-errors`.

### 2. Event page

- **Signal that exists:** the same request log, for `GET /v1/events/by-slug/:slug`, and the load balancer metrics.
- **Alarms that stand in for it:** the same four.
- **Gap:** the page itself is rendered by the web server on Vercel, which none of the AWS metrics see. An outage of the web app, DNS or Cognito sign-in is invisible until the outside-in check of [SOC-INF-06](../compliance/gaps.md#infrastructure-and-ci-tickets) exists. Until then this objective measures the API half only.

### 3. Payment capture by the promised time

The promise is the go/no-go time shown on the commit screen ([payments.md](../architecture/payments.md)). Go/no-go records its decision first, then captures or releases in batches, and books a job to resume if the worker stops.

- **Signal that exists:** the payments tables themselves. Holds whose event's go/no-go time has passed and whose payment is still open are late; a query over them is the measure.
- **Alarms that stand in for it:** the payments alarms, one per case a person must act on ([payments-alarms.md](payments-alarms.md)): `hold-retry-given-up`, `check-overdue`, `captured-without-spot`, `reconciliation-mismatch`, `reconciliation-failed`; the payments queue's dead-letter alarm (`outpost-<env>-payments-dlq.fifo-not-empty`, name as the queues module builds it); `<env>-worker-errors`.
- **Gap:** nothing counts "captured late" directly, and nothing alarms when the worker is simply not running (count 0, or stuck). An "oldest unsettled hold past go/no-go" metric from the nightly reconciliation would close both.

### 4. Notifications

- **Signal that exists:** SQS publishes `ApproximateAgeOfOldestMessage` for the notifications queue without any setup; it is the delay. The worker logs each send.
- **Alarms that stand in for it:** the notifications dead-letter alarm (any message that failed every retry), `<env>-worker-errors`.
- **Gap:** no alarm on queue age, so a slow or stopped worker is silent until messages reach the dead-letter queue. No measure of delivery after the hand-off: an email SES accepted and a mailbox refused counts as sent (SES bounce and complaint events are not collected yet).

## Recovery targets

These are set in [ADR 0042](../adr/0042-log-retention-immutability-and-backups.md) and repeated in [business continuity](../compliance/policies/business-continuity.md); this table only adds the operational route. RPO is how much recent data may be lost, RTO how long until service is back. For prod:

| Scenario | RPO | RTO | Route |
|---|---|---|---|
| Bad release (code) | 0 | 1 hour | [rollback.md, Code](rollback.md#code) |
| Bad migration or corrupted data | 5 minutes (UNVERIFIED) | 4 hours | [rollback.md, Migrations, case 3](rollback.md#3-data-was-destroyed) |
| Database instance or zone failure | 5 minutes (UNVERIFIED) | 4 hours | The same restore; shorter with Multi-AZ ([SOC-INF-02](../compliance/gaps.md#infrastructure-and-ci-tickets)) |
| Region lost | 24 hours, once backups are copied ([SOC-INF-01](../compliance/gaps.md#infrastructure-and-ci-tickets)) | 72 hours | Not written |
| Account compromised | 24 hours | 72 hours | [Breach runbook](../compliance/runbooks/breach-notification.md) |

Two cautions. The 4 hour figures depend on cutting the environment over to a restored database, which is not rehearsed ([SOC-INF-11](../compliance/gaps.md#infrastructure-and-ci-tickets)). And the objectives above are looser than these targets allow on purpose: one 4 hour recovery uses more than a month's 99.5% budget, so an incident of that size is a missed objective, reported as one.

Dev and staging have no objectives. Dev's backups are kept 7 days.

## What to build to measure these properly

In order of value, none of it built:

1. An outside-in check of the web app's event page and sign-in, from outside AWS and Vercel (SOC-INF-06).
2. An alarm on `ApproximateAgeOfOldestMessage` for the notifications and payments queues.
3. Metric filters on the request log for the join routes and the event page (count, server errors, time), so objectives 1 and 2 have their own alarms.
4. A "holds past go/no-go and still open" number, logged by the nightly reconciliation and alarmed above zero for more than an hour.
