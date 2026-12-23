# Vendor register

*As of 2026-12-11. Owner: Security and Privacy Officer. Policy: [vendor management](policies/vendor-management.md). Review each vendor yearly; the "Last review" column records it.*

Facts about vendors' certifications, regions and terms are **UNVERIFIED** until someone checks the vendor's trust centre and records the date in "Last review". Accounts for several of these do not exist yet (2026-12-11).

**This file is quoted by the product.** The "Companies that hold your data" section of a person's data export (`apps/api/src/data-rights/companies.ts`) names vendors from this register, and a unit test fails if a name there is not in this file. Rename or remove a vendor here only together with that list.

| Vendor | Tier | Used for | Outpost data it gets | Where processed | Assurance (to verify) | DPA / terms | Exit plan | Last review |
|---|---|---|---|---|---|---|---|---|
| **Amazon Web Services** | 1 | All backend hosting: ECS, RDS, S3, CloudFront, Cognito, SES, SQS, KMS, Secrets Manager, Rekognition, GuardDuty, CloudTrail | Everything: the database, photos, sign-in identities, emails sent, logs, and (when data export is on) a private bucket of copies people asked for, each kept until its retention ends | `ca-west-1` (Calgary) for data at rest; CloudFront edge caches public photos and map tiles worldwide; Rekognition availability in `ca-west-1` is UNVERIFIED (if absent, images go to another region, which must be decided) | SOC 1, 2 and 3, ISO 27001, PCI DSS; reports in AWS Artifact | AWS Customer Agreement with the Data Processing Addendum (accepted with the account) | Terraform is portable in shape only; data exports with `pg_dump` and S3 copy | Not yet |
| **Vercel** | 1 | Hosts and runs the Next.js web app | Requests from web users, including their session cookies and the pages rendered with their data; server logs | United States regions (function region choice UNVERIFIED; no Canadian region known) | SOC 2 Type II, ISO 27001 (UNVERIFIED) | Vercel DPA (UNVERIFIED as to acceptance flow) | The web app is standard Next.js and can run on AWS (ECS or Amplify) | Not yet |
| **Stripe** | 1 | Payments and host payouts (M3) | Payer name, email, card details (entered directly into Stripe, never seen by Outpost), host identity and bank details for Connect | United States and others | PCI DSS Level 1 service provider, SOC 1 and 2 (UNVERIFIED) | Stripe Services Agreement and DPA | Payment data stays with Stripe; switching processors means hosts re-onboard | Not yet |
| **Expo (EAS)** | 1 | Builds the iOS and Android apps; delivers push notifications | Push tokens and notification text (event names, people's first names); app build secrets | United States (UNVERIFIED) | SOC 2 (UNVERIFIED) | Expo terms and DPA (UNVERIFIED) | Send pushes through APNs and FCM directly; build locally or on other CI | Not yet |
| **GitHub** | 1 | Source code, CI/CD (Actions), evidence workflow artifacts | Code, ADRs, CI logs; encrypted evidence bundles; no production personal data | United States | SOC 1 and 2 Type II, ISO 27001 (UNVERIFIED) | GitHub Customer Agreement and DPA | Every clone is a full copy; workflows are plain YAML | Not yet |
| **Google** | 2 | Sign in with Google (through Cognito); Places API for venue search | Sign-in: Google returns name and email to Cognito. Places: search text and place ids only, no user identity | United States and global | SOC 2 and ISO 27001 for Google Cloud (UNVERIFIED) | Google Cloud terms and Data Processing Addendum; Google sign-in branding and user data policies | Email code and Apple sign-in remain; venue search can move to another places provider | Not yet |
| **Apple** | 2 | Sign in with Apple (through Cognito); App Store distribution and push delivery (via Expo) | Name and email (or a relay address) at sign-in; app distribution metadata | United States and global | Apple's own security and privacy commitments (no SOC 2 report known; UNVERIFIED) | Apple Developer Program License Agreement | Email code and Google sign-in remain | Not yet |
| **Sentry** (**not in use as of 2026-12-22**; used once switched on, [ADR 0065](../adr/0065-error-reports-with-sentry.md), Proposed) | 2 | Error reports from the web app, API and worker, once a DSN is set | The kind of error, our own file names and line numbers, the route's pattern, error codes. No names, emails, ids, page addresses, request content or free text. A browser's report also brings the connection's IP address and browser type, which Sentry is asked not to store | United States (Iowa) or European Union (Frankfurt), chosen once by the owner; account settings may be in the US either way (Sentry docs, 2026-12-22) | SOC 2, ISO 27001 (listed on Sentry's pricing page; reports not read) | Data processing addendum 5.1.0, accepted online when the account is made | Remove the DSNs: reports stop, logs and alarms stay in CloudWatch | Not yet |
| **Domain registrar and DNS** | 2 | The Outpost domain | Contact details of the owner | To be chosen | To be checked | To be checked | Transfer the domain | Not chosen |
| **Email provider (staff mailboxes)** | 2 | The privacy inbox, security contact, alerts inbox | Privacy requests, breach reports, alerts | To be chosen | To be checked | To be checked | Export mailboxes | Not chosen |
| **On-call tool** | 2 | Paging for alarms ([ADR 0043](../adr/0043-alarms-and-on-call-routing.md)) | Alarm text (no personal data) | To be chosen | To be checked | To be checked | Email fallback is always on | Not chosen |
| **Password manager** | 1 | Break-glass and vendor credentials | Credentials | To be chosen | To be checked | To be checked | Export vault | Not chosen |
| **Protomaps / OpenStreetMap data** | 3 | Map tile data, downloaded once and self-hosted ([ADR 0024](../adr/0024-self-hosted-map-tiles.md)) | None | n/a | n/a | ODbL licence attribution | Re-download | Not yet |
| **Semgrep, Aqua (Trivy)** | 3 | Open-source scanners run inside GitHub Actions | Source code is scanned on GitHub's runners; nothing is sent to the vendors (metrics off) | n/a | n/a | Open-source licences | Other scanners | 2026-12-11 |

## Complementary user entity controls

A vendor's SOC 2 report lists controls it expects its customers to run. Fill this in when reading each report; the common ones for these vendors are covered as follows:

| Expected of Outpost | Covered by |
|---|---|
| Manage who has access to the vendor account, with MFA | [Access control](policies/access-control.md), quarterly review |
| Configure the service securely (encryption, public access, logging) | Terraform and the evidence checks |
| Protect credentials and keys issued by the vendor | Secrets Manager; OIDC instead of keys for AWS from CI |
| Report suspected incidents to the vendor | [Incident response](policies/incident-response.md#communication) |
| Back up data the vendor does not back up for you | [Backup and restore](policies/backup-and-restore.md) |
