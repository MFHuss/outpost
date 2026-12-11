# Incident response policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-06-11 (six months: depends on choosing an on-call tool).*

## Purpose

When something goes wrong (an attack, a leak, an outage, a mistake that exposes data) Outpost notices, contains it, tells the people who must be told, recovers, and learns from it.

## Scope

Security incidents (unauthorised access, malware, account takeover, a vendor breach affecting Outpost data), privacy incidents (personal information lost, disclosed or accessed without authority, including by mistake), and availability incidents (outage or data loss).

## Roles

- **Incident lead:** the Security and Privacy Officer, or whoever is on call until they take over. Decides severity, coordinates, decides on notification.
- **Responder:** the system owner or engineer doing the technical work.
- With one person these are the same; the written record is what keeps the response honest.

## Severity

| Severity | Examples | Response starts |
|---|---|---|
| SEV-1 | Confirmed breach of restricted or personal data; attacker with access to prod; prod down or data lost | Immediately, any hour |
| SEV-2 | Suspected breach; GuardDuty high finding; a security control turned off; partial outage | Within 4 hours |
| SEV-3 | GuardDuty medium finding; vulnerability reported by an outsider; failed evidence check | Next business day |
| SEV-4 | Low-risk event worth recording | Within a week |

## Triage

Alerts arrive by email, and by page once an on-call tool is set up ([ADR 0043](../../adr/0043-alarms-and-on-call-routing.md)). Until then the alerts inbox is checked at least twice a day, and before and after travel days the owner arranges cover or accepts the gap in the risk register.

Every GuardDuty finding of medium or higher, every alert that a security control was changed, every report to the security contact ([SECURITY.md](../../../SECURITY.md)) and every suspected data exposure is triaged: is it real, what data and people could be affected, what severity. The triage result is written in the incident log, even when the answer is "false positive".

## Response steps

1. **Open a record** (a private issue or document): time noticed, by whom, what is known. Keep a timeline as you go; it becomes the breach record if personal information is involved.
2. **Contain:** revoke sessions or keys, disable the affected account or route, block at the WAF, scale a service to zero, or restrict a bucket, as needed. Prefer reversible steps. Preserve evidence: do not delete logs, snapshots or the affected resources; take a snapshot first.
3. **Assess:** what happened, since when, what data and how many people, whose (users, hosts, vendors). Use CloudTrail, the app audit log, application and WAF logs, and GuardDuty.
4. **Decide on notification** with the [breach notification runbook](../runbooks/breach-notification.md) whenever personal information may be involved. The decision and its reasons are recorded even if the answer is not to notify.
5. **Eradicate and recover:** fix the cause, rotate credentials, restore from backup if data was damaged ([backup and restore](backup-and-restore.md)), and watch for recurrence.
6. **Close with a review** within 10 business days for SEV-1 and SEV-2: what happened, what went well, what to change, with tickets. No blame.

## Communication

- People affected and regulators: per the breach runbook.
- Vendors: tell a vendor when the incident started on their side or they can help contain it; ask them for their incident report.
- Partners (venues, community organisers) whose data is affected: notify as for individuals.
- Public status: once a status page exists (SOC-INF-06).
- Police or lawyers: as the incident lead decides, recorded.

## Requests for data from authorities

A request from police, a court or a government body for someone's data goes to the Security and Privacy Officer. Check it is genuine and has legal authority (a warrant, production order or similar; legal advice when unsure), disclose only what it requires, and record the request, the authority, what was disclosed and when in the private disclosure log. Tell the person unless the law or the order forbids it.

## Exercises

A tabletop exercise each year (first: before public launch, SOC-ORG-07), walking a realistic scenario (for example, a leaked database snapshot, or a staff account taken over) through these steps and the breach runbook, with a short written record.

## Related

[Breach notification runbook](../runbooks/breach-notification.md); [logging and monitoring](logging-and-monitoring.md); [business continuity](business-continuity.md); control matrix rows CC7.3 to CC7.5, P6.2, P6.3, P6.6.
