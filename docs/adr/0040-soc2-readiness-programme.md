# 0040. SOC 2 readiness from the start, with controls and evidence kept in the repository

- Status: Proposed (2026-12-11; awaiting Fahad's confirmation)
- Related: [0015](0015-public-repository.md), [0025](0025-ci-roles-detection-and-database-roles.md), [0041](0041-security-scanning-in-ci.md), [0042](0042-log-retention-immutability-and-backups.md), [0043](0043-alarms-and-on-call-routing.md), [0044](0044-evidence-collection-and-repository-controls.md)

## Context

Outpost handles personal information about people in Calgary: names, email addresses, where they go, who they go with, and (for some) sensitive interests and a home address used as an event's place. Partners such as venues and community organisations, and later payment and vendor integrations, will ask how that information is protected. A SOC 2 report is the usual answer in North America, and Canadian privacy law (PIPEDA, and Alberta's PIPA for an Alberta-based organisation; both UNVERIFIED as to exact scope) sets duties that overlap with it: safeguards, accountability, breach reporting and record keeping.

Nothing is deployed yet (2026-12-11). Building the controls in now costs far less than retrofitting them, and most of them are things a careful small team does anyway. The team is one owner plus automation, so the control set has to be one person can run.

SOC 2 is an attestation by a licensed CPA firm against the AICPA Trust Services Criteria (2017, with revised points of focus in 2022; UNVERIFIED as to the current revision). A Type I report covers design at a point in time; a Type II covers operation over a period, typically 3 to 12 months (UNVERIFIED). Nothing in this repository is an attestation or legal advice.

## Decision

1. **Scope, in order.** The Security criteria (CC1 to CC9) first, because every SOC 2 report includes them. Then Availability (A1), Confidentiality (C1) and Privacy (P1 to P8), which matter for an app that holds location and social data. PIPEDA and Alberta PIPA obligations are mapped alongside the Privacy criteria.
2. **The control matrix lives in the repository** (`docs/compliance/control-matrix.md`), one row per criterion, each marked met, partial or gap, and linked to the Terraform, workflow or code that implements it and the evidence an auditor would ask for. Gaps become numbered tickets in `docs/compliance/gaps.md`.
3. **A lean policy set** (`docs/compliance/policies/`), written for a team of one to five: each policy has an owner, an approval date and a review date, and says what is actually done rather than what a large company would do. The policies are engineering documents and hold nothing private, so they can stay in the public repository ([0015](0015-public-repository.md)). Anything that names people other than by role, or holds contracts, insurance or legal advice, goes in the private companion repository.
4. **Evidence is produced by automation where possible**: CI history, scan results and SBOMs on every build, a monthly evidence bundle, and a quarterly restore drill ([0041](0041-security-scanning-in-ci.md), [0042](0042-log-retention-immutability-and-backups.md), [0044](0044-evidence-collection-and-repository-controls.md)).
5. **No compliance automation platform yet.** Vanta, Drata, Secureframe and similar tools collect evidence and track controls for a yearly fee (several thousand US dollars and up; UNVERIFIED). They are worth reconsidering once an audit is booked, mainly for the auditor relationship, policy templates and HR evidence. The matrix and scripts here are written so they map onto such a tool later.
6. **Target:** a readiness assessment once the first real users are on prod, then a Type I, then a Type II over the following 6 to 12 months (all timing UNVERIFIED and Fahad's call).

## Consequences

- Every new feature or infrastructure change has to keep its row in the matrix true. The pull request checklist in `docs/compliance/policies/change-management.md` asks for it.
- Some criteria cannot be met by code: board oversight, HR screening, training, vendor reviews, insurance. They are listed as organisational gaps for Fahad.
- With one person, segregation of duties is limited. The policies name compensating controls (automation that cannot be skipped, required checks, a monthly review of merged changes and access) instead of pretending otherwise.
- The documents will drift unless reviewed. Each policy carries a review date, and the evidence workflow reports failed checks monthly.

## Alternatives considered

- **Wait until a customer asks.** Cheaper now, much more expensive later: retrofitting log retention, backups and access control to a running system, and having no history of operating them for a Type II.
- **ISO 27001 instead.** Better known outside North America and certifies the management system rather than attesting to controls. Most of the work overlaps; SOC 2 fits North American partners better. Can be added later.
- **Buy a platform now.** Adds cost and a vendor with broad read access to the AWS and GitHub accounts before there is anything to audit.
