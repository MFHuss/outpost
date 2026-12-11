# Information security policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Sets what Outpost protects, why, who is responsible, and which other policies hold the detail. It is the top of the policy set.

## Scope

Everyone with access to Outpost systems or data (founder, employees, contractors), and every system that stores or processes Outpost data: AWS accounts, the GitHub repository and workflows, Vercel, Stripe, Expo, Google and Apple developer accounts, the domain and email, and the laptops and phones used to reach them.

## Objectives

1. **Security:** only authorised people and services reach systems and data, and only for what they need.
2. **Availability:** the app is up for Calgary users when they plan and attend events; recovery targets are in the [business continuity policy](business-continuity.md).
3. **Confidentiality:** restricted data (sensitive interests, private addresses, payment references, staff-only reports) is seen only by the person it is about and the few roles that need it.
4. **Privacy:** personal information is collected, used, kept and disclosed as the privacy notice says, in line with PIPEDA and Alberta PIPA (UNVERIFIED as legal analysis).

## Roles

| Role | Responsible for | Held by (2026-12-11) |
|---|---|---|
| Security and Privacy Officer | This policy set, risk register, incidents and breach decisions, vendor reviews, access reviews, privacy requests; the person accountable under PIPEDA's accountability principle | Fahad |
| System owner | Architecture, infrastructure, change approval for prod, backups and recovery | Fahad |
| Engineer | Building and reviewing changes under the secure development and change management policies | Fahad, plus automated coding sessions working through pull requests |
| Staff (moderator, admin) | Moderation in the app, under the acceptable use policy; access only through the admin console | Fahad |
| Contractor | Only what their written engagement allows, with time-limited access | None |

**One person, many roles.** Where segregation of duties would normally apply (approving one's own change, reviewing one's own access), the compensating controls are: automation that cannot be skipped (required checks, scoped CI roles, environment approvals recorded by GitHub), complete logs that the person cannot alter (CloudTrail with Object Lock, the append-only audit log), and a monthly self-review written down and kept. When a second person joins, they take the reviewer role first.

## Policy

1. **Least privilege, by default.** Access is granted per role, for a reason, and removed when the reason ends ([access control](access-control.md)).
2. **Everything is code.** Infrastructure is Terraform, deploys are a workflow, and changes go through pull requests ([change management](change-management.md)). Changes by hand in a cloud console are for emergencies and are written up afterwards.
3. **Encrypt everything at rest and in transit.** AWS managed or customer managed keys for every store; TLS for every connection; application-layer encryption for restricted data ([data classification](data-classification-and-retention.md)).
4. **No long-lived secrets in code or CI.** CI reaches AWS through OIDC roles; app secrets live in Secrets Manager; gitleaks scans every change.
5. **Log and watch.** Security-relevant actions are logged and kept, and failures alert a person ([logging and monitoring](logging-and-monitoring.md)).
6. **Plan for failure.** Backups are tested; incidents follow a written process ([incident response](incident-response.md), [backup and restore](backup-and-restore.md)).
7. **Know the vendors.** Every vendor that touches data is in the [register](../vendor-register.md) and reviewed yearly.
8. **Assess risk yearly** and on major change ([risk assessment](risk-assessment.md)).
9. **People acknowledge the policies** when they join and yearly, and complete security and privacy training yearly.

## Exceptions

An exception is written in the risk register with the reason, the compensating control, the owner and an expiry date, and approved by the Security and Privacy Officer. Accepted vulnerabilities use `.trivyignore.yaml` the same way.

## Enforcement

Breaking a policy on purpose can end someone's access or engagement. Mistakes are handled as incidents without blame: the goal is to fix the process.

## Related

All the policies in [this folder](README.md); [control matrix](../control-matrix.md); [ADR 0040](../../adr/0040-soc2-readiness-programme.md).
