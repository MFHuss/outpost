# Runbook: quarterly access review and monthly change review

*Owner: Security and Privacy Officer. Policy: [access control](../policies/access-control.md). When: access review in the first two weeks of January, April, July and October; change review monthly, with the evidence bundle.*

Takes about an hour. Write the record as you go (template at the end) and file it in the evidence store.

## 1. Gather

- The latest monthly evidence bundle (run [`evidence.yml`](../../../.github/workflows/evidence.yml) by hand if it is more than two weeks old) and decrypt it.
- From it: `github/collaborators.json`, `github/environments.json`, `github/deploy-keys.json`, `github/webhooks.json`, `aws-<env>/iam-roles.json`, `aws-<env>/iam-credential-report.csv`, `aws-<env>/iam-users.json`, `checks.tsv`.
- App staff roles: **not possible yet as written.** [`scripts/compliance/staff-roles.sql`](../../../scripts/compliance/staff-roles.sql) is meant to run as the read-only database role (`outpost_readonly`), but nothing can sign in as that role: it has no password, and no policy grants `rds-db:connect` for it (see `ensure-app-role.sql`). The one-off migrate task runs as the master user and cannot mint IAM tokens ([ADR 0025](../../adr/0025-ci-roles-detection-and-database-roles.md)). What is missing: a `rds-db:connect` grant on `dbuser:<resource id>/outpost_readonly` for one dedicated review role, and a small command in the migrate image that gets a token and runs the script as that user (an open question in [open-questions.md](../../open-questions.md#from-the-docs-versus-code-lane-2026-12-16)). Until then, write "App staff roles: not reviewed, tooling missing" in the record and raise it as a ticket. Do not run the script with the master credentials from a laptop. If the owner decides to accept a reviewed one-off task running as master for this read (the route [change management](../policies/change-management.md) item 10 allows for data fixes), record that decision in the review, the task's run id and the output's location. Last sign-in is not stored yet; check it in the Cognito console.

## 2. Review each system

For each, list every account or role and answer: Is this person or service still here? Do they still need this level? Is MFA on? Remove or reduce anything that fails.

| System | Where to look | Check |
|---|---|---|
| AWS (each account) | IAM Identity Center users, groups and permission sets; `iam-users.json` and the credential report; `iam-roles.json` | No IAM users with console passwords or access keys; root has MFA and no keys; every role is one Terraform knows (CI roles, task roles, service-linked roles); no unknown trust policies |
| GitHub | `collaborators.json`, organisation members if any, deploy keys, webhooks, Actions secrets and variables (names) | Each collaborator known with the right role; MFA required; no unused deploy keys or webhooks |
| GitHub environments | `environments.json` | staging and prod require a reviewer and allow `main` only |
| Vercel | Team members, tokens | Members known; `VERCEL_TOKEN` is the only token and is scoped |
| Stripe | Team members and API keys (restricted keys only) | Members known; keys rotated if anyone with access left |
| Expo | Organisation members, access tokens | Members known |
| Google Cloud | IAM on the Places and OAuth project; API keys and their restrictions | Keys restricted to the API and origin |
| Apple Developer | Team members, keys | Members known |
| Domain, DNS, email, password manager | Account users | MFA on; recovery contacts current |
| Outpost app staff | `staff-roles.sql` output (not possible yet, see section 1) | Each moderator and admin still active and still needed |
| Database roles | `ensure-app-role.sql` in the repository | No roles other than master, app, read-only, migrate and `rds*` system roles (ask: `SELECT rolname FROM pg_roles`) |

## 3. Devices

For each person with production access, confirm (screenshot or attestation): disk encryption on, screen lock 5 minutes or less, OS up to date. Record retired devices and that they were wiped.

## 4. Fix and record

Make the changes, then fill in the record. Anything that cannot be fixed at once becomes a ticket with a date.

## 5. Monthly review of merged changes

Because there is no second approver ([change management](../policies/change-management.md)), each month, with the evidence bundle:

1. Open `github/merged-prs.json` and `github/workflow-runs.json`.
2. For each merged pull request: did the required checks pass, does the description explain it, did anything touch infrastructure, workflows, auth, encryption or the accepted-risk list without a reason? Look at any that did.
3. For each deploy to staging or prod: was it approved in the environment, and is there a restore point?
4. Note anything odd and raise a ticket. Record "reviewed N pull requests, M deploys, findings: ..." in the month's evidence note.

## Record template

```
Access review: <quarter, e.g. 2027-Q1>
Reviewer: <name>     Date: <yyyy-mm-dd>     Evidence bundle: <run id>

System          Accounts reviewed   Removed/changed   MFA all on   Notes
AWS (prod)
AWS (staging)
AWS (dev)
GitHub
Vercel
Stripe
Expo
Google Cloud
Apple
Domain/DNS/email
Password manager
App staff roles
Database roles
Devices

Changes made:
Tickets raised:
Signed: <name>
```
