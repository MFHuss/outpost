# Logging events and what stays out of logs

*As of 2026-12-11. Closes SOC-APP-08 and SOC-APP-09 ([gaps.md](gaps.md)). Controls: CC7.2, CC7.3, C1.1, CC6.7 ([control-matrix.md](control-matrix.md)). Alarm design: [ADR 0043](../adr/0043-alarms-and-on-call-routing.md); retention: [ADR 0042](../adr/0042-log-retention-immutability-and-backups.md).*

The API and the worker write one JSON line per event with pino. Both use the same options (`apps/api/src/common/logging.ts`), so the rules below hold for both. Pino writes `level` as a number: 30 info, 40 warn, 50 error, 60 fatal.

## Levels

- **Level 50 and above means something is broken on our side.** The error alarm ([alarms.tf](../../infra/modules/environment/alarms.tf), `app_errors`) counts these lines and pages someone.
- **Responses with status 400 to 499 log at warn (40).** An expired token, a refused staff action, a missing page, a rate limit or a bad request body is the caller's problem. A test (`apps/api/src/common/logging.spec.ts`) asserts that 401, 403, 404 and 429 log below 50 and a 500 logs at 50. A request body that is not valid JSON is rejected before the request logger runs and is not logged at all (checked in the same test: no line, at any level).
- **5xx responses log at error (50).**
- **Health checks are not logged.** `/health` and `/health/ready` are probed every few seconds by the load balancer. A failed readiness check writes one warn line (`Not ready`, with the reason) instead, so a database outage is seen by the healthy-hosts alarm and not by the error alarm.

## Security events

A security event has a top-level `event` field, so a CloudWatch metric filter can match it with `{ $.event = "role.granted" }`. Names are stable: renaming one breaks an alarm, so add a new name instead. The names are constants in `SECURITY_EVENTS`, and a test asserts the list.

| Event | Level | Written when | Fields |
|---|---|---|---|
| `auth.token_invalid` | warn | A bearer token fails verification (bad signature, expired, wrong pool) | `route` |
| `authz.forbidden` | warn | A signed-in person is refused a staff-only route (`RolesGuard`) | `userId`, `route` |
| `role.granted` | info | An operator grants a role with the `grant-role` command | `userId`, `role`, `via` |
| `role.revoked` | info | An operator revokes a role with the `grant-role` command | `userId`, `role`, `via` |
| `throttle.limited` | warn | The rate limiter refuses a request (429) | `userId` (when signed in), `route` |
| `account.deleted` | info | A person's deletion has committed | `userId` |
| `data.exported` | info | **Reserved.** Emitted by the data export job once SOC-APP-05 ships; nothing writes it yet | `userId` |

`route` is the method and the route pattern (`GET /v1/admin/users`), never the URL with its query string. Events carry identifiers only: no email, name, token or request content. Role changes are also written to the audit log table, which stays the record of who did what ([SOC-APP-07](gaps.md) ships a copy of those rows to the logs). `role.granted` and `role.revoked` come from the `grant-role` command. They reach CloudWatch only if the command runs as an ECS task in the API log group; no documented procedure says where operators run it. If it runs from a laptop, the audit table is the only durable record and the event is for the operator's terminal and any local capture.

`auth.token_invalid` is written only on routes that require a token. On an optional-auth route (the event page, explore, communities) a bad or expired token is treated as anonymous and writes no event: this is deliberate, so a stale tab does not look like a failed sign-in. `authz.forbidden` is written only for role checks. The `account_suspended` and `onboarding_required` refusals from `AuthGuard` are ordinary 403 responses at warn and carry no event.

### Adding alarms

`infra/modules/environment/alarms.tf` already has a log metric filter on level 50 (`app_errors`, pattern `{ $.level >= 50 }`). A filter on role changes follows the same shape with a different pattern. **UNVERIFIED and not applied:** this sample has not been run through `terraform validate` or against CloudWatch's filter syntax.

```hcl
resource "aws_cloudwatch_log_metric_filter" "role_changes" {
  for_each       = local.app_log_groups
  name           = "${local.name}-${each.key}-role-changes"
  log_group_name = each.value
  pattern        = "{ ($.event = \"role.granted\") || ($.event = \"role.revoked\") }"
  metric_transformation {
    name      = "RoleChanges"
    namespace = local.metrics_ns
    value     = "1"
  }
}
```

Not added yet: nobody is deployed, and a sensible threshold (any role change at all, since the first admin is made by hand) is a decision for the on-call setup in [ADR 0043](../adr/0043-alarms-and-on-call-routing.md). The same pattern works for a spike in `auth.token_invalid` or `throttle.limited`.

## What stays out of logs

Checked 2026-12-11 for the API, the worker and the web server.

| Risk | What we do |
|---|---|
| `Authorization` and cookie headers | Redacted (`[redacted]`), as before. `Set-Cookie` on responses too |
| Query strings (`?email=`, `?invite=` tokens) | The logged URL has no query string, and the `query` and `params` objects are not logged. Only the path is kept |
| Tokens in paths (`DELETE /v1/me/push-tokens/:token`) | The path segment is replaced with `[redacted]` |
| Request bodies | Not logged by pino-http. `req.body` is also on the redaction list in case code logs it |
| `email`, `dateOfBirth`, `address`, `token`, `invite`, `password` in any logged object | Redacted wherever they appear, up to three levels deep, so a row or a job payload passed to the logger is covered |
| Prisma errors, whose message prints the arguments of the failed call and whose `meta` can hold values | `meta` is dropped and the message is cut to its last line (the reason). The stack of a Prisma error is dropped |
| The `grant-role` command | Prints and logs the user id, not the email |
| Web server (`apps/web`) | Checked: it writes only a configuration problem at start-up and the status code of a failed token revocation. No personal data. Vercel's own request logs are not ours to control (see SOC-APP-20) |

**Not covered, and why.** `X-Forwarded-For` and `remoteAddress` stay in the request line: they are how abuse is traced, the load balancer's own logs would carry them if enabled, and removing them would make a rate-limit alarm unactionable. Free text inside an error message that is not a Prisma error (for example a library that repeats an email in its exception) is not scrubbed; the rule for new code is to log identifiers, never values. Nest's own handler logs the message and stack of an unhandled exception as plain strings, which redaction paths cannot reach. A reviewer should treat `logger.*(…)` calls that pass a user-supplied string as a finding.

## Tests

- `apps/api/src/common/logging.spec.ts`: the event names; levels for 401, 403, 404, 429, malformed JSON and 500; one event line each for `auth.token_invalid`, `authz.forbidden` and `throttle.limited` with `event` at the top level; a request carrying each secret (invite token, email, date of birth, address, push token, bearer token) and a worker-style job failure, asserting none appears in the output.
- `apps/api/src/health.controller.spec.ts` and `apps/api/test/security.e2e-spec.ts`: the readiness check, including a database that never answers.
