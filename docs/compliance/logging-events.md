# Logging events and what stays out of logs

*As of 2026-12-11. Closes SOC-APP-08 and SOC-APP-09 ([gaps.md](gaps.md)). Controls: CC7.2, CC7.3, C1.1, CC6.7 ([control-matrix.md](control-matrix.md)). Alarm design: [ADR 0043](../adr/0043-alarms-and-on-call-routing.md); retention: [ADR 0042](../adr/0042-log-retention-immutability-and-backups.md).*

The API and the worker write one JSON line per event with pino. Both use the same options (`apps/api/src/common/logging.ts`), so the rules below hold for both. Pino writes `level` as a number: 30 info, 40 warn, 50 error, 60 fatal.

## Levels

- **Level 50 and above means something is broken on our side.** The error alarm ([alarms.tf](../../infra/modules/environment/alarms.tf), `app_errors`) counts these lines and pages someone.
- **Responses with status 400 to 499 log at warn (40).** An expired token, a refused staff action, a missing page, a rate limit or a bad request body is the caller's problem. A test (`apps/api/src/common/logging.spec.ts`) asserts that 401, 403, 404 and 429 log below 50 and a 500 logs at 50. A request body that is not valid JSON, is too large (413) or has an unsupported encoding (415) is rejected before the request logger runs: Nest turns the body parser's error into an `HttpException`, which it does not log, so no line is written at any level (checked in the same test). That depends on `@nestjs/platform-express` 12.6.3 or later, which the lockfile pins; an older install logs each such request at error through `ExceptionsHandler`, and the test would fail.
- **5xx responses log at error (50).**
- **Health checks are not logged.** `/health` and `/health/ready` are probed every few seconds by the load balancer. A failed readiness check writes one warn line (`Not ready`, with the reason) instead, so a database outage is seen by the healthy-hosts alarm and not by the error alarm.

## Security events

A security event has a top-level `event` field, so a CloudWatch metric filter can match it with `{ $.event = "role.granted" }`. Names are stable: renaming one breaks an alarm, so add a new name instead. The names are constants in `SECURITY_EVENTS`, and a test asserts the list.

| Event | Level | Written when | Fields |
|---|---|---|---|
| `auth.token_invalid` | warn | A bearer token fails verification (bad signature, expired, wrong pool) | `route` |
| `authz.forbidden` | warn | A signed-in person is refused a staff-only route (`RolesGuard`) | `userId`, `route` |
| `authz.reauth_required` | warn | A staff member's sign-in is too old for the route: older than 12 hours for any staff route, or 10 minutes for a destructive one (`RolesGuard`, [ADR 0054](../adr/0054-staff-session-limits-and-recent-sign-in.md)) | `userId`, `route` |
| `role.granted` | info | An operator grants a role with the `grant-role` command | `userId`, `role`, `via` |
| `role.revoked` | info | An operator revokes a role with the `grant-role` command | `userId`, `role`, `via` |
| `throttle.limited` | warn | The rate limiter refuses a request (429), including a refused token from an address that has sent more than 30 in a minute (SOC-APP-25; that request writes no `auth.token_invalid`) | `userId` (when signed in), `route`, `reason: refused_token` for the refused-token limit |
| `account.deleted` | info | A person's deletion has committed | `userId` |
| `recap.removed` | info | Someone other than staff takes a recap photo down (ADR 0050): its uploader deletes it, a host removes it, or a person in it asks (`DELETE /v1/recaps/:id`, `POST /v1/recaps/:id/take-me-out`) | `eventId`, `reason` (`uploader`, `host`, `person_in_photo`), `userId` except for `person_in_photo`: the requester is never logged |
| `event.chat_link_changed` | info | A host or co-host sets, changes or clears an event's group chat link (ADR 0047), on create, edit or `PUT /v1/events/:id/chat-link` | `userId`, `eventId`, `change` (`set`, `changed`, `cleared`), `linkType`, `linkHost`. Never the link: it is an invite |
| `vendor.booking_answered` | info | A venue answers or withdraws through its emailed link ([ADR 0049](../adr/0049-venue-booking-requests.md)). Only an answer that changed the booking is logged | `vendorId`, `bookingId`, `via` (`link`), `change` (`withdrawn`, on a withdrawal) |
| `vendor.link_refused` | warn | A venue link route refuses a call: unknown or altered token, wrong link, superseded, too late, closed | `reason` (the error code). Never the token |
| `vendor.flagged` | warn | A venue uses "Not the right contact", "Report this request" or "Stop emails" | `vendorId`, `bookingId`, `reason` (`not_us`, `bad_request`, `stop_emails`) |
| `vendor.contact_changed` | info | Staff add a vendor or change its contact address | `userId` (the staff member), `vendorId`, `change` (`set`, `changed`). Never the address |
| `data.exported` | info | The worker finished building a person's copy of their data (ADR 0051). Written only when the feature is on, which needs a bucket and a retention (OQ-5) | `userId` |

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

## Audit lines

*As of 2026-12-16 ([ADR 0057](../adr/0057-audit-log-copy-outside-the-database.md), Proposed). These are not security events and are not in `SECURITY_EVENTS`; they are a copy of the `audit_log` table.*

The worker's audit shipper (`apps/api/src/worker/audit-shipper.ts`) writes one info line per audit row, with `event: 'audit'` and these fields: `auditId`, `at`, `action`, `actorId`, `subjectType`, `subjectId`, `meta`, and `metaDropped: true` when something was left out.

- **Delivery is at least once.** A batch that fails after some lines were written is tried again, so a reader must de-duplicate on `auditId`.
- **Only listed metadata leaves the database.** `apps/api/src/worker/audit-meta.ts` lists the keys copied for each action. Free text (`reason`, the search text `q`) and anything not listed are dropped, and the line says so with `metaDropped: true`. An action that is not listed gets `metaDropped: true` even with no metadata, so it gets noticed. A unit test fails when an action written in `apps/api/src` has no entry.
- **Needs info level.** If `LOG_LEVEL` hides info lines the shipper does not start, because it would delete queue rows whose lines were never written. Outside `APP_ENV=local` it logs one error saying so. The rows wait in `audit_log_unshipped`; nothing is lost.
- **Stale queue.** It warns when the oldest queued row is over 10 minutes old, at most once per 10 minutes. No alarm uses this yet.
- **Not checked:** that the lines arrive in CloudWatch Logs, what retention they get (they share the worker's log group, 90 days in staging and prod, 14 in dev, until OQ-5 decides a separate group), and a real worker process running the shipper. The tests use a fake sink.

## What stays out of logs

Checked 2026-12-11 for the API, the worker and the web server.

| Risk | What we do |
|---|---|
| `Authorization` and cookie headers | Redacted (`[redacted]`), as before. `Set-Cookie` on responses too |
| Query strings (`?email=`, `?invite=` tokens) | The logged URL has no query string, and the `query` and `params` objects are not logged. Only the path is kept |
| Tokens in paths (`DELETE /v1/me/push-tokens/:token`) | The path segment is replaced with `[redacted]` |
| Request bodies | Not logged by pino-http. `req.body` is also on the redaction list in case code logs it |
| Personal keys in any plain object passed to the logger | Matched by name, not from a fixed list: any key ending in `email`, `token`, `password`, `secret`, `address` or `dateOfBirth`, a person's name (`name`, `fullName`, `displayName`, `firstName`, `lastName`, `username`, `cognitoUsername`) and `invite`. So `inviteLinkToken` and `contactEmail` are covered without being listed. The value becomes `[redacted]`, to five levels deep, in objects and arrays. Not every key ending in `Name` (`queueName`, `modelName` stay). Class instances such as a Prisma row's model object are plain objects once fetched, so a row is covered; an `Error` is handled by the error serializer. Exact paths (`req.body`, headers) are also redacted |
| Prisma errors, whose message prints the arguments of the failed call and whose `meta` can hold values | `meta` is dropped and the message is cut to its last line (the reason). The stack of a Prisma error is dropped. For every error, anything that looks like an email address in the message or stack becomes `[email]` (a provider such as SES can name the recipient in a rejection; that wording is UNVERIFIED) |
| Nested objects on any error: a Stripe SDK error's `raw`, `payment_method`, `payment_intent` or `headers` (which can carry `billing_details.name` or `card.last4`), an HTTP client's `config`, Prisma's `meta` | Since 2026-12-12 (reviews of #49 and #51) the error serializer keeps only an allow-list of plain-value fields (`KEPT_ERROR_FIELDS`: type, name, message, stack, code, errno, syscall, status, status code, and Stripe's raw type, decline code, doc URL, param, request id, charge id, payment method type, Prisma's client version and error code, the AWS SDK's `$fault`) and drops everything else. It adds the ids of the PaymentIntent or SetupIntent a Stripe error names, as `payment_intent_id` and `setup_intent_id`, and an HTTP exception's own error code (`{ code: 'card_declined' }`) as `code`; the AWS SDK's `$metadata` (request id, attempts) is kept. stripe-node's field names are UNVERIFIED for every error class. A `cause`, an Error or not, is serialized by the same rules, three levels deep: a wrapped Prisma error's message is cut down, and a plain `email` on a non-Error cause is dropped. pino's own serializer folds a cause's message and stack into the outer error's; the serializer reads the original error instead, so they stay apart. Email-like strings are blanked in the message and in the message lines of a stack, not in its frames (pnpm paths such as `vitest@5.0.2_@types+node` look like addresses). Tested in `apps/api/src/common/logging.spec.ts` |
| The `grant-role` command | Prints and logs the user id, never the email or username, including when no account matches. A grant of a role already held and a revoke of a role not held write no audit row and no event |
| Web server (`apps/web`) | Checked: it writes only a configuration problem at start-up and the status code of a failed token revocation. No personal data. Next.js also logs an error a page throws, with its message. Vercel's own request logs are not ours to control (see SOC-APP-20) |

**The client address is kept, as `clientIp`.** Every request line carries `clientIp` (Express `req.ip`, which honours the trusted proxy hops, so behind the load balancer it is the caller and not the balancer) and the `X-Forwarded-For` header. The standard `remoteAddress` and `remotePort` fields are not logged: behind the load balancer they name the balancer. Why keep an address at all: investigating a burst of `auth.token_invalid`, `authz.forbidden` or `throttle.limited` needs to know where it came from, SOC-APP-09 says to drop `X-Forwarded-For` only if it is not needed, and the rate limiter itself keys on it. An address is personal information, so it stays under the 90 day retention of [ADR 0042](../adr/0042-log-retention-immutability-and-backups.md) and is not copied into events. Since 2026-12-16 ([ADR 0058](../adr/0058-visitor-address-behind-the-web-server.md)), when `VISITOR_ADDRESS_SECRET` is set, a request the web server signed carries the visitor's address in `clientIp` (with `clientIpVia: "web"`) instead of Vercel's; the rate limits use the same value. The signed `x-outpost-visitor` header itself is redacted, in the API's logs and in the WAF's, so the address is logged once. A header that is present but refused gives a warning naming only the reason (`shape`, `time` or `signature`), at most once a minute per reason per task.

**Not covered, and why.** Free text inside an error message is scrubbed only for email-like strings and Prisma's argument dump; a library that repeats a name or a phone number in its exception is not caught, so the rule for new code is to log identifiers, never values. Errors logged through Nest (`logger.error(err)`) go through the same error serializer. A string logged as a message is not scrubbed at all. A reviewer should treat `logger.*(…)` calls that pass a user-supplied string as a finding.

## Error reports to Sentry

*As of 2026-12-22 ([ADR 0065](../adr/0065-error-reports-with-sentry.md), Proposed). Off, and nothing sent, until a DSN is set.*

Once on, the error behind each API and worker line at level 50 and above also goes to Sentry, as do errors thrown by the web server and in browsers. The rules above decide what our logs hold; reports leave our accounts, so theirs are stricter: no ids of people at all, no URLs, and an error's message only when it has one of a few known shapes. `packages/error-reporting/src/index.ts` is the list of what may be sent. Its tests read the bytes that would leave the process.

## Tests

- `apps/api/src/common/logging.spec.ts`: the event names; levels for 401, 403, 404, 429, 413, 415, malformed JSON and 500; `clientIp` present and `remoteAddress` absent; one event line each for `auth.token_invalid`, `authz.forbidden` and `throttle.limited` with `event` at the top level; a request carrying each secret (invite token, email, date of birth, address, push token, bearer token) and a worker-style job failure, asserting none appears in the output; keys matched by pattern (`inviteLinkToken`, `fullName`, `displayName`, `cognitoUsername`) and an email inside an error message.
- `apps/api/src/common/client-address.spec.ts`: `clientIp` is the signed visitor's address with `clientIpVia: "web"`, the source address for a direct call, and the `x-outpost-visitor` header never appears in the output.
- `apps/api/src/health.controller.spec.ts` and `apps/api/test/security.e2e-spec.ts`: the readiness check, including a database that never answers.
- `packages/error-reporting/src/index.test.ts`, `apps/web/src/lib/error-reporting.test.ts` and `apps/api/src/common/error-reports.spec.ts`: the exact content of an error report from a server, a browser and the API and worker; nothing sent without a DSN or for an expected error.
