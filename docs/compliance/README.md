# Compliance: SOC 2 readiness and Canadian privacy law

*As of 2026-12-11. Owner: Fahad (founder; acting Security and Privacy Officer). Status: readiness work, nothing audited. Decision record: [ADR 0040](../adr/0040-soc2-readiness-programme.md).*

Outpost is being built so that it can pass a SOC 2 examination and meet its duties under Canadian privacy law without a rebuild. This folder is where that is tracked. It is engineering documentation, not legal advice and not an attestation: facts about the law, the AICPA criteria and vendors that have not been checked against the source are marked **UNVERIFIED**.

## What is here

| Document | What it is for |
|---|---|
| [control-matrix.md](control-matrix.md) | Every SOC 2 criterion in scope (CC1 to CC9, A1, C1, P1 to P8), how Outpost meets it, where it is implemented, what evidence an auditor would ask for, and whether it is met, partial or a gap |
| [gaps.md](gaps.md) | Numbered tickets for the gaps: app changes (SOC-APP-nn), infrastructure (SOC-INF-nn) and things only the owner can do (SOC-ORG-nn) |
| [route-inventory.md](route-inventory.md) | Every API route and who may call it; compared with the code by a test |
| [logging-events.md](logging-events.md) | Security event names, log levels, and what is kept out of logs |
| [evidence.md](evidence.md) | What evidence is produced, by what, how often, and where it is kept |
| [policies/](policies/README.md) | The policy set, each with an owner and a review date |
| [vendor-register.md](vendor-register.md) | Vendors that store or process Outpost data, what they get, where, and their assurance reports |
| [risk-register.md](risk-register.md) | The current risk assessment |
| [runbooks/](runbooks/) | Step-by-step procedures: [breach notification](runbooks/breach-notification.md), [quarterly access review](runbooks/access-review.md), [restore drill](runbooks/restore-drill.md), [putting messages back from a dead-letter queue](runbooks/dlq-redrive.md) |

## Scope

- **SOC 2 Trust Services Criteria** (AICPA, 2017 criteria with 2022 points of focus; UNVERIFIED as to any later revision): Security (common criteria CC1 to CC9) first, then Availability (A1), Confidentiality (C1) and Privacy (P1 to P8). Processing Integrity is out of scope until payments carry real money; it is the obvious next addition then.
- **PIPEDA** (federal), including the breach of security safeguards rules and the 24-month breach record ([runbooks/breach-notification.md](runbooks/breach-notification.md)). UNVERIFIED.
- **Alberta PIPA**, which governs personal information an Alberta organisation collects in Alberta, and its duty to notify the Alberta Information and Privacy Commissioner of breaches with a real risk of significant harm. UNVERIFIED.
- **Not yet assessed:** Quebec's Law 25 (applies if Quebec residents use the app; UNVERIFIED), Canada's anti-spam law (CASL) for marketing email, and PCI DSS beyond Stripe's hosted payment fields (SOC-APP-17).

The system in scope is the production environment: the API and worker on AWS ECS in `ca-west-1`, the RDS database, S3 media, Cognito, the web app on Vercel, the iOS and Android apps, and the GitHub repository and workflows that build and deploy them. Staging runs the same Terraform with the same settings, so evidence from it is useful before prod exists. Dev is out of scope.

## Where things stand (2026-12-11)

Counted from the [control matrix](control-matrix.md):

| Status | Rows |
|---|---|
| Met (designed and in code or Terraform, or inherited from a vendor) | 15 |
| Partial | 35 |
| Gap | 6 |

"Met" means designed and implemented in this repository. Nothing has operated yet: there are no users, nothing is deployed, and no AWS account exists. A Type II report needs the controls to operate over a period (usually 3 to 12 months; UNVERIFIED), so that clock starts at the first prod deploy.

**The most important gaps** (all in [gaps.md](gaps.md)):

1. **SOC-APP-01:** Next.js 16.3.8 had two CRITICAL advisories (remote code execution) fixed in 16.4.1. Upgraded to 16.4.6 and removed from the scan's allow list on 2026-12-11; the scan passes without them. Closed.
2. **SOC-ORG-01 to 03:** approve the policies, name the Privacy Officer publicly, and apply the GitHub settings and rulesets.
3. **SOC-APP-05 and 06:** people cannot yet download their data or see what they agreed to and when; PIPEDA access requests would be handled by hand.
4. **SOC-INF-01:** backups live in one region and one account.

## Compliance automation platforms

Vanta, Drata, Secureframe and similar platforms connect to AWS, GitHub and HR tools, collect evidence continuously, track policies and acknowledgements, and introduce auditors. They cost several thousand US dollars a year and up (UNVERIFIED). They are an **option for later**, worth a look once an audit is booked ([ADR 0040](../adr/0040-soc2-readiness-programme.md)). The matrix, the evidence scripts and the policies here are written so they can be moved into such a tool.

## How to keep this current

- A pull request that changes a control (Terraform under `infra/`, a workflow, auth, logging, deletion or encryption code) updates the matching row in the matrix. The [change management policy](policies/change-management.md) has the checklist.
- The monthly [evidence workflow](evidence.md) reports any control check that fails.
- Each policy has a review date; the [policy index](policies/README.md) lists them.
