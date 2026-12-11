# Risk register

*Owner: Security and Privacy Officer. Method: [risk assessment policy](policies/risk-assessment.md). Scores are likelihood × impact, each 1 to 5, before and after the controls listed.*

**Reviews:**
- 2026-12-11: first register, built from the [December 2026 security review](../security/review-2026-12.md) and the SOC 2 readiness work. Nothing is deployed, so likelihoods are estimates for the first year after launch. Not yet approved by the owner.

| ID | Risk | L | I | Inherent | Controls (current and planned) | Residual | Treatment and owner |
|---|---|---|---|---|---|---|---|
| R01 | A user sees another user's private data through an authorisation bug (attendance, blocks, private places) | 4 | 4 | 16 | Deny-by-default guard; 404 ownership checks; privacy rule tests; route review in the security review; route inventory test (SOC-APP-15) | 6 | Treat. System owner |
| R02 | Exposure of restricted data (sensitive interests, home addresses) by database theft or backup leak | 2 | 5 | 10 | Field encryption with KMS and purpose context; key policy excludes administrators from use; audit of reads; database never public | 4 | Treat. Security and Privacy Officer |
| R03 | A critical vulnerability in a dependency or the base image is exploited | 4 | 5 | 20 | Trivy and Semgrep on every change and weekly; Dependabot; fix times in the secure development policy; WAF. Next.js CRITICAL advisories fixed 2026-12-11 (SOC-APP-01). Open: 56 accepted findings, one CRITICAL in dev tooling (SOC-APP-02, 03) | 8 | Treat: SOC-APP-02, 03. System owner |
| R04 | The owner's accounts (AWS, GitHub, email) are taken over by phishing | 3 | 5 | 15 | MFA with passkeys or hardware keys everywhere; Identity Center; no long-lived keys; tamper and root sign-in alerts; CloudTrail locked | 5 | Treat: SOC-ORG-03. Owner |
| R05 | A staff account (moderator or admin) is taken over or misused | 3 | 4 | 12 | Roles checked per request; every staff lookup and action audit-logged; staff cannot suspend admins. Open: staff MFA (SOC-APP-04), session limits (SOC-APP-18) | 6 | Treat. Security and Privacy Officer |
| R06 | A user account is taken over (email code phishing, mailbox compromise) | 4 | 3 | 12 | Passwordless sign-in; refresh token revocation; short refresh lifetime; rate limits; Cognito threat protection available if needed | 8 | Accept with review 2027-06. Owner |
| R07 | A host uses an event to lure or harm attendees | 2 | 5 | 10 | 18+ gate; public venue guidance; reports and moderation; blocks; private places shown only to confirmed guests | 6 | Treat (product safety). Owner |
| R08 | Data lost through a bad migration or operator mistake | 3 | 4 | 12 | Expand-and-contract migrations; restore point before each migration; 35-day PITR; deletion protection; quarterly restore drill | 4 | Treat. System owner |
| R09 | Loss of the AWS region or the AWS account | 1 | 5 | 5 | Terraform rebuild; backups in a second region and account (SOC-INF-01) | 5 (3 after SOC-INF-01) | Accept until launch; treat with SOC-INF-01. System owner |
| R10 | A breach is not noticed, or noticed and not reported in time | 3 | 4 | 12 | GuardDuty; alarms; tamper alerts; incident response policy; breach runbook. Open: on-call tool, tabletop (SOC-ORG-07) | 6 | Treat. Security and Privacy Officer |
| R11 | Personal data ends up in logs, CI output or artifacts | 3 | 3 | 9 | Redaction of auth headers; evidence bundles encrypted; task logs kept out of public Actions logs. Open: wider redaction (SOC-APP-09) | 4 | Treat. System owner |
| R12 | A supply chain attack through a GitHub Action, npm package or base image | 3 | 5 | 15 | Actions pinned to SHAs; tools pinned by version or digest; lockfile with frozen installs; CI roles scoped to one workflow on `main`; SBOMs; Dependabot | 8 | Treat. System owner |
| R13 | A vendor (Vercel, Stripe, Expo) has a breach affecting Outpost data | 2 | 4 | 8 | Minimum data per vendor; vendor reviews and DPAs (SOC-ORG-06); incident communication | 6 | Transfer (contracts) and accept. Security and Privacy Officer |
| R14 | Payment fraud: stolen cards, fake paid events, payout abuse (from M3) | 4 | 4 | 16 | Stripe Radar; capped early payouts for trusted hosts only ([ADR 0014](../adr/0014-host-payout-timing.md)); charges only at go/no-go; audit of money movements (SOC-APP-17) | 8 | Treat with M3. Owner |
| R15 | The owner is unavailable (illness, travel) during an incident | 3 | 4 | 12 | Runbooks; emergency access envelope; alarms routed to a pager; accept gaps in writing before travel | 8 | Accept until a second person joins; review 2027-06. Owner |
| R16 | A privacy law duty is missed (access request deadline, breach report, notice content) | 3 | 3 | 9 | Breach runbook; data inventory; Privacy Officer named; export feature (SOC-APP-05); legal review of the notice (SOC-ORG-08) | 4 | Treat. Security and Privacy Officer |
| R17 | Denial of service or a launch crowd overwhelms the API | 3 | 3 | 9 | WAF rate rule; per-user rate limits; load tests; alarms; manual scaling | 6 | Treat (autoscaling SOC-INF-05 later). System owner |
| R18 | A secret is committed to the public repository | 3 | 4 | 12 | gitleaks on every change; secret scanning with push protection (SOC-ORG-02); secrets only in Secrets Manager; `.gitignore` | 4 | Treat. System owner |
| R19 | Evidence is lost, so an audit period cannot be shown | 3 | 3 | 9 | Monthly evidence workflow; filing step; evidence store with Object Lock later (SOC-INF-07) | 4 | Treat. Owner |
