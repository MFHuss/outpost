# Access control and access review policy

*Owner: Security and Privacy Officer. Status: draft, 2026-12-11. Approved: not yet. Next review: 2027-12-11.*

## Purpose

Makes sure only the right people and services reach Outpost systems and data, with the least access they need, and that this is checked every quarter.

## Scope

People: everyone in the [information security policy's](information-security.md#roles) roles. Systems: AWS (all accounts), GitHub, Vercel, Stripe, Expo (EAS), Apple and Google developer consoles, Google Cloud (Places and sign-in), the domain registrar and DNS, the email provider, the password manager, and staff roles inside the Outpost app. Service identities: CI roles, ECS task roles, database roles.

## Policy

### Authentication

1. Every person has their own named account on every system. No shared accounts, except the AWS root users and similar break-glass accounts, whose credentials live in the password manager with MFA, are never used day to day, and whose use alerts the owner.
2. **MFA everywhere it is offered**, using a passkey, hardware key or authenticator app; SMS only where nothing else exists.
3. **AWS:** people sign in through IAM Identity Center with MFA and get short-lived role sessions. No IAM users with passwords or access keys. CI uses GitHub OIDC roles scoped to one workflow file on `main` and one GitHub environment ([`infra/modules/github-oidc`](../../../infra/modules/github-oidc/README.md)).
4. **App users** sign in through Cognito (email code, Google or Apple). **Staff** (moderators and admins) will need a second factor (SOC-APP-04).
5. Passwords, where still used, come from the password manager and are unique.

### Authorisation

6. Access is by role, not by person. Roles and what they grant:

| Role | AWS | GitHub | App |
|---|---|---|---|
| Owner / system owner | Administrator permission set (break-glass for changes outside Terraform) and a read-only set for daily use | Admin | Admin |
| Engineer | Read-only permission set in dev, none in staging or prod; changes only through pull requests and the deploy workflow | Write | None |
| Moderator | None | None | Moderator |
| Contractor | As the engagement says, time-limited | Write on a fork or branch, never admin | None |

7. Service identities get the minimum: task roles under a permissions boundary, separate app, read-only and migration database roles, the apply role scoped per environment, and read-only roles for plan and evidence.
8. Production data is never copied to a laptop or to dev. Support questions are answered through the admin console, which writes an audit row for each lookup.

### Joiners

9. Access is requested in writing (an issue or email) stating the role and reason, approved by the Security and Privacy Officer, and granted at the lowest role that works. The request and approval are kept.
10. Before getting production access: a background check where lawful and proportionate, the policies read and acknowledged, and training done.
11. App staff roles are granted only with the `grant-role` command, which writes an audit row ([`apps/api/src/cli/grant-role.ts`](../../../apps/api/src/cli/grant-role.ts)).

### Leavers and changes

12. When someone leaves or no longer needs access: remove it from every system in the scope list on their last day (same day for an involuntary exit), rotate any shared break-glass secret they could have seen, and record it.
13. When a role changes, access from the old role is removed when the new one is granted.

### Quarterly access review

14. Every quarter (January, April, July, October, in the first two weeks) the Security and Privacy Officer reviews every account and role on every system in scope, following [the access review runbook](../runbooks/access-review.md), and removes anything not needed. The signed review goes into the evidence store.
15. Until there is a second person, the owner reviews their own access; the review record lists every account with MFA status, so an auditor can see the result.

## Related

[Access review runbook](../runbooks/access-review.md); [acceptable use](acceptable-use.md); [ADR 0025](../../adr/0025-ci-roles-detection-and-database-roles.md); control matrix rows CC6.1 to CC6.3.
