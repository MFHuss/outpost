# Logging and monitoring policy

*Owner: System owner. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Security-relevant activity is recorded, kept long enough, protected from tampering, and watched, so that problems are noticed and investigations have what they need.

## What is logged

| Source | What | Retention | Protection | Where set |
|---|---|---|---|---|
| CloudTrail (every region) | Every AWS management action, and reads and writes of the Terraform state | 365 days | S3 Object Lock (GOVERNANCE), log file validation, bucket denied to the CI roles | [`account-security`](../../../infra/modules/account-security/main.tf) |
| App audit log | Staff lookups and moderation actions, role grants, sensitive reads, money movements | 2 years (proposed) | Append-only for the app's database role; copy to logs planned (SOC-APP-07) | [`schema.prisma`](../../../apps/api/prisma/schema.prisma) (`AuditLogEntry`) |
| API and worker logs | Requests (method, path, status, timing, user id), errors, job outcomes; auth headers and cookies redacted | 90 days (staging, prod) | CloudWatch, read access limited to administrators | [`ecs-service`](../../../infra/modules/ecs-service/main.tf), [`app.module.ts`](../../../apps/api/src/app.module.ts) |
| Load balancer and WAF | WAF decisions and request metadata, auth and cookie headers redacted | 90 days | CloudWatch | [`waf`](../../../infra/modules/waf/main.tf) |
| VPC flow logs | Network connections | 90 days | CloudWatch | [`network/flow-logs.tf`](../../../infra/modules/network/flow-logs.tf) |
| Postgres | Slow statements, errors, connections | 90 days | CloudWatch | [`rds`](../../../infra/modules/rds/main.tf) |
| GuardDuty | Threat findings | GuardDuty's own retention (90 days, UNVERIFIED) and email | | [`account-security`](../../../infra/modules/account-security/main.tf) |
| GitHub | Workflow runs, merged changes, settings changes (audit log on paid plans, UNVERIFIED) | Per GitHub; monthly copy in the evidence bundle | | [`evidence.yml`](../../../.github/workflows/evidence.yml) |
| Vercel | Function and request logs | Per Vercel plan (short; UNVERIFIED) | | SOC-APP-20 |

Every CloudWatch log group has a retention period; Terraform refuses less than 90 days outside dev, and the monthly evidence check flags any group without one.

## What is never logged

Passwords, one-time codes, tokens, cookies, secret values, card data, decrypted restricted data (sensitive interests, private addresses), and request bodies that carry personal data. A log line found to contain any of these is an incident (SEV-3 at least): delete or expire the data where possible, and fix the code.

## Monitoring and alerts

| Signal | Alert | Goes to |
|---|---|---|
| GuardDuty finding, medium or higher | EventBridge rule | Security topic: email, and pager once set up |
| Someone stops or changes CloudTrail, GuardDuty, a KMS key, the S3 public access block or Object Lock; root sign-in | EventBridge rules | Security topic |
| API or load balancer 5xx, p95 latency, no healthy API task | CloudWatch alarms | Alerts topic: email, and pager once set up |
| API or worker error logs | Metric filter and alarm | Alerts topic |
| Database CPU, free storage, free memory | CloudWatch alarms | Alerts topic |
| Messages in a dead-letter queue | CloudWatch alarm | Alerts topic |
| Failed control check | Monthly evidence run warning | Workflow summary and email from GitHub |
| New vulnerability | Weekly scan failure; Dependabot alert | GitHub notification |

## Policy

1. Logs are kept for at least the periods above, and security logs cannot be changed or deleted by the CI roles or the app.
2. Clocks: all AWS services use UTC; application timestamps are UTC in storage.
3. Every alert reaches a person, and every alarm has an action (checked monthly).
4. Alerts are triaged per the [incident response policy](incident-response.md#triage).
5. Access to logs is part of the quarterly access review; logs are Confidential data.
6. Alarm thresholds and new alerts are changed through Terraform ([ADR 0043](../../adr/0043-alarms-and-on-call-routing.md)).

## Related

[ADR 0042](../../adr/0042-log-retention-immutability-and-backups.md); control matrix rows CC7.1 to CC7.3, CC2.1.
