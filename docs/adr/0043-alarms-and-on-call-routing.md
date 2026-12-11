# 0043. Service alarms, routed to email and an on-call pager

- Status: Proposed (2026-12-11; awaiting Fahad's confirmation)
- Related: [0025](0025-ci-roles-detection-and-database-roles.md), [0042](0042-log-retention-immutability-and-backups.md)

## Context

Until this decision the only alarms were the dead-letter queue alarms, sent by email, and GuardDuty findings, also by email. Nothing noticed the API being down, the database filling up, or the app logging errors. Email is easy to miss at night or while travelling. SOC 2 asks that anomalies are detected and acted on (CC7.2, CC7.3) and that availability is monitored (A1.1).

## Decision

**Alarms** (`infra/modules/environment/alarms.tf`), all on the environment's alerts topic, with thresholds in one `alarms` variable so they can be tuned without code changes:

- load balancer 5xx and API 5xx over 5 minutes;
- API p95 latency over 2 seconds for 15 minutes;
- no healthy API task for 3 minutes (only while the API is meant to run);
- API and worker errors, from a metric filter on the JSON logs (pino level 50 or above);
- database CPU, free storage and freeable memory;
- the existing dead-letter queue alarms.

Each alarm also sends its OK, so a page that resolves itself says so.

**Routing.** Each SNS topic (the environment's alerts topic and the account's security topic) can have, besides email, an **HTTPS subscription to an on-call tool**. Its URL usually contains an integration key, so it is stored in Secrets Manager under `outpost/<env>/oncall/` and read by Terraform, not written into `TFVARS` (a GitHub variable, readable by collaborators). The CI roles may read that path and no other new one.

**Which tool** is Fahad's choice and not built in: anything that accepts SNS over HTTPS works (PagerDuty, Opsgenie, incident.io and Better Stack all document an SNS integration; UNVERIFIED as to current plans and pricing). Until one is chosen, alerts go by email only, and the incident response policy says how often the inbox is checked.

## Consequences

- The secret's value still ends up in Terraform state, which is encrypted, private and has its reads recorded.
- Thresholds are guesses for a small launch; the first weeks in prod will need tuning, recorded as changes to the `alarms` variable.
- Error alarms depend on the app logging errors at level 50 or above and not logging expected client errors at that level. The app ticket on security event logging (SOC-APP-08) covers this.

## Alternatives considered

- **AWS Chatbot (Amazon Q Developer in chat applications) to Slack.** Free and convenient, but a chat channel is not a pager and there is no Slack workspace yet. Can be added to the same topics later.
- **SMS subscriptions on the topic.** Simple, but SMS from SNS needs an origination identity in Canada and has per-message costs (UNVERIFIED); no acknowledgement or escalation.
- **CloudWatch Synthetics canary.** Checks the API from outside, including DNS and TLS. Worth adding once there is a public domain; listed as a gap.
