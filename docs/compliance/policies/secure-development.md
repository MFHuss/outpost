# Secure development policy

*Owner: System owner. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Security is designed and tested into Outpost as it is built, and known vulnerabilities are fixed within set times.

## Scope

All code in this repository (API, worker, web, mobile, shared packages, Terraform, workflows, scripts) and its dependencies, including code written by automated coding sessions.

## Policy

### Design

1. New features that handle personal data, money, authorisation or a new vendor get a short threat review in the pull request or ADR: what could go wrong, for whom, and what stops it. Use the categories in the December 2026 [security review](../../security/review-2026-12.md) (OWASP ASVS and the API Security Top 10).
2. Deny by default: every API route needs a signed-in user unless it is explicitly marked public; object access checks return 404 rather than 403 so ids cannot be probed.
3. Validate every input at the edge (zod schemas, UUID pipes) and use parameterised queries only.
4. Restricted data is encrypted at the application layer. Reads of sensitive interests are audit-logged; reads of a private home address are not yet (SOC-APP-26) ([data classification](data-classification-and-retention.md)).
5. Heavy or asynchronous work goes through the outbox and a queue, never on the request path.

### Build and test

6. Tests cover authorisation for every new route (owner, other user, staff, signed out) and privacy rules (blocks, hidden attendance, private places).
7. End-to-end tests run as the least-privileged database role, so anything the app cannot do in prod fails in CI.
8. Secrets never enter the repository: gitleaks runs on every change; `.env` files are ignored; examples use placeholders.
9. GitHub Actions are pinned to commit SHAs; tools are pinned to exact versions or image digests.

### Dependencies and vulnerabilities

10. Dependabot proposes monthly updates and security updates as advisories appear. Trivy and Semgrep run on every change and weekly ([ADR 0041](../../adr/0041-security-scanning-in-ci.md)).
11. **Fix times** from when a finding is known (CVSS or the scanner's severity, adjusted for whether the code is reachable in production):

| Severity | Fix or mitigate within |
|---|---|
| Critical | 7 days (before any deploy if found before launch) |
| High | 30 days |
| Medium | 90 days |
| Low | Next routine update |

12. A finding that cannot be fixed in time is accepted in `.trivyignore.yaml` (or excluded in `security.yml` for Semgrep) with a statement, a ticket and an expiry no more than 90 days out, approved by the system owner through the code owner review. It is re-assessed at expiry.
13. New dependencies are checked for maintenance, licence and popularity before adding; prefer the standard library and existing dependencies.

### Release

14. SBOMs are produced for every build; the prod release's SBOMs are filed with that month's evidence.
15. A yearly security review (first: December 2026) and, before public launch, an outside penetration test of the API and web app.

### Training

16. Everyone who writes code for Outpost completes secure coding and privacy training when they join and yearly (for example the OWASP Top 10 material and the Office of the Privacy Commissioner of Canada's guidance for businesses; free). Completion is recorded privately.

### Automated coding sessions

17. Code written by AI coding sessions follows the same rules: it arrives only as pull requests, passes the same checks, and is reviewed by the owner. Sessions never receive production credentials.

## Related

[Change management](change-management.md); [`security.yml`](../../../.github/workflows/security.yml); control matrix rows CC6.8, CC7.1, CC8.1.
