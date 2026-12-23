# Threat model

*Written 2026-12-22 from the code and decisions on `main`. Nothing is deployed, so every control here is "as built", not "as observed in production". Review it when a flow below changes, and at least with each security review.*

This page says where data crosses a boundary, what could go wrong at each crossing for the flows that matter most, which control exists today (by file or ADR) and what is still open. It does not repeat the two reviews: findings are cited by id from the [API, worker, web and infrastructure review](review-2026-12.md) (`API-`, `WRK-`, `WEB-`, `INF-`) and the [mobile review](mobile-review-2026-12.md) (`MOB-`). Likelihood and impact scoring lives in the [risk register](../compliance/risk-register.md); tickets live in [gaps.md](../compliance/gaps.md).

## Who might attack, and what they want

| Actor | Wants |
|---|---|
| A stranger on the internet | Free use of costly routes, account takeover, scraped personal data |
| A signed-in person acting against another | To find where someone lives, learn what someone is (faith, orientation, health), keep contact after a block, see who went where |
| A host or guest cheating on money | A payout without an event, a refund and the goods, a chargeback after attending |
| Someone holding a venue's email link | To answer for the venue, or to learn about an event they were not sent |
| A staff member, or someone with a staff session | To read private data without a reason, or act without a trace |
| Someone with a stolen pipeline or cloud credential | To change infrastructure or read the database |
| A vendor, by fault rather than malice | An outage or a breach at Stripe, AWS, Vercel, Google or Expo ([vendor register](../compliance/vendor-register.md)) |

## Data flows and trust boundaries

```mermaid
flowchart LR
  subgraph Internet["Untrusted: browsers, phones, mail clients"]
    B["Browser"]
    M["Mobile app"]
    V["Venue's mail client"]
  end
  subgraph Vercel["Vercel"]
    W["Web server (Next.js)"]
  end
  subgraph AWS["AWS account, one per environment"]
    ALB["Load balancer + WAF"]
    API["API tasks"]
    WK["Worker tasks"]
    DB[("Postgres, private subnets")]
    Q["SQS + Scheduler"]
    S3[("Media bucket")]
    CDN["CloudFront, public/ only"]
    KMS["KMS field key"]
    COG["Cognito user pool"]
  end
  subgraph Vendors["Other vendors"]
    ST["Stripe"]
    GP["Google Places"]
    RK["Rekognition"]
    SES["SES"]
    EX["Expo push"]
  end
  B -->|"1 cookies"| W
  B -->|"2 sign-in pages"| COG
  B -->|"3 card details"| ST
  B -->|"4 presigned upload"| S3
  M -->|"5 bearer token"| ALB
  W -->|"6 bearer token, signed visitor address"| ALB
  V -->|"7 link token"| W
  ALB --> API
  API --> DB
  API -->|"8 outbox"| Q --> WK
  API --> KMS
  WK --> DB
  WK --> S3
  WK --> RK
  WK --> SES
  WK --> EX
  API --> GP
  API <-->|"9 API calls, signed webhooks"| ST
  WK --> ST
  CDN --> S3
```

Boundaries, and what is trusted across each:

1. **Internet to web server.** Nothing from the browser is trusted. The session is kept in `__Host-` cookies; the web server refreshes and validates tokens ([ADR 0016](../adr/0016-web-session-handling.md), [ADR 0027](../adr/0027-web-session-and-browser-hardening.md)).
2. **Internet to API.** Every route is denied unless a guard allows it; identity comes only from a Cognito token the API verifies itself (`apps/api/src/auth/auth.guard.ts`, `token-verifier.ts`). The web server is not trusted more than a phone: it forwards the person's token. The one thing taken on its word is the visitor's address, and only with a signature ([ADR 0058](../adr/0058-visitor-address-behind-the-web-server.md)).
3. **API to worker.** Messages are written to an outbox table in the same transaction as the change and re-checked against the database when handled ([ADR 0006](../adr/0006-async-and-scheduling.md); WRK-3, WRK-7).
4. **App to database.** Private subnets, security groups for the API and worker only, the app's own role with IAM sign-in once switched on ([ADR 0022](../adr/0022-app-database-role-with-iam-auth.md)).
5. **App to vendors.** Outbound over TLS on port 443 only. Inbound from a vendor only as a signed webhook (Stripe).
6. **People to the cloud account.** Single sign-on with MFA, no IAM users; the pipeline signs in with short-lived OIDC tokens to roles with scoped policies and a permissions boundary ([ADR 0025](../adr/0025-ci-roles-detection-and-database-roles.md), `infra/modules/github-oidc`).
7. **The public repository.** All code and docs are public ([ADR 0015](../adr/0015-public-repository.md)). No control may rely on the code being secret, and Actions logs are public.

## Threats by flow

### Payments

Money is held, captured, refunded and paid out through Stripe; Outpost keeps a ledger ([payments.md](../architecture/payments.md), ADRs [0030](../adr/0030-paid-participation-model.md) to [0034](../adr/0034-payment-provider-interface.md), [0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md)).

| Threat | Control today | Still open |
|---|---|---|
| Card numbers reach Outpost's servers or logs | The card form is Stripe's own element in Stripe's frame; the web loads only Stripe.js, and the CSP allows Stripe's origins only when a key is set ([ADR 0036](../adr/0036-card-entry-on-the-web.md)) | The PCI scope note and fraud rules of [SOC-APP-17](../compliance/gaps.md#app-tickets). CSP origins UNVERIFIED until a test-mode run |
| A forged webhook marks a payment captured | Signature check on the raw body before anything is read (`apps/api/src/payments/webhooks.ts`, `provider/stripe.ts`); handlers are written so that a repeated event changes things once (`payment-webhooks.ts`) | Events about connected accounts arrive with a second signing secret the API does not know yet (separate change, 2026-12-22) |
| The same action runs twice (retry, duplicate message) and money moves twice | Idempotency keys on provider calls and on ledger transactions; an idempotency conflict is treated as "unknown", never "refused" ([ADR 0031](../adr/0031-payments-ledger.md), [ADR 0048](../adr/0048-transfer-outcome-unknown-and-sweeper.md)) | None known |
| The ledger and the provider drift apart unnoticed | Entries must sum to zero per currency, enforced by the database; nightly reconciliation with an alarm ([ADR 0032](../adr/0032-nightly-payments-reconciliation.md), [payments-alarms.md](../operations/payments-alarms.md)) | Never run against live Stripe |
| A host takes an early payout and no event happens | Early payout is a capped share, only for hosts with history or trusted by hand, recovered on cancel ([ADR 0014](../adr/0014-host-payout-timing.md), [ADR 0033](../adr/0033-early-payout-implementation.md)); the fee and the caps are settings | The real fee is undecided. Recovery from a host with no balance depends on Stripe |
| A guest disputes a charge after attending | Payout of the rest waits for a dispute buffer (`PAYOUT_DISPUTE_BUFFER_DAYS`) | A dispute raises an alarm with a [runbook](../operations/payments-alarms.md#dispute), but it is not recorded in the ledger, does not stop the payout by itself, and a lost one is not taken back from the host. Stripe Radar rules not chosen |
| A staff or operator action moves money without a trace | `settle-refund` sends nothing: it records a payment made elsewhere, is audited, and is run as a one-off task that CloudTrail records ([staff-commands.md](../operations/staff-commands.md)) | Audit log integrity work in [SOC-APP-07](../compliance/gaps.md#app-tickets) |
| The Stripe secret key leaks | Secrets Manager, read only by the API and worker task roles; never in Terraform variables, `TFVARS` or logs ([SOC-APP-09](../compliance/gaps.md#app-tickets)) | Use a restricted key rather than the full secret key (not decided; UNVERIFIED which permissions the calls need) |

### Private identity interests

Some interests reveal faith, orientation, health or origin. A person may keep them private and still be matched on them ([ADR 0008](../adr/0008-identity-tags-and-sensitive-data.md), [identity communities](../product/identity-communities.md)).

| Threat | Control today | Still open |
|---|---|---|
| A database reader (SQL injection, a leaked snapshot, a curious operator) reads them | Encrypted in the app before they are stored. The key policy lets only the API's role use the key for the purpose `sensitive_interests`, and the encryption context also names the person (`apps/api/src/privacy/field-cipher.ts`, `sensitive-interests.ts`, `infra/modules/environment/kms.tf`) | The worker and the migrate task cannot decrypt them, by design; a restore into another environment cannot either ([rollback.md](../operations/rollback.md)) |
| They leak through another surface: a feed reason, a notification, a log line, an export | Privacy rules checked surface by surface in review section 3.4; personal data kept out of logs ([SOC-APP-09](../compliance/gaps.md#app-tickets)) | The class of finding in API-2, API-3 and WRK-6: a rule enforced on one surface and missed on a new one. Each new surface needs its own test |
| Membership of an identity community is inferred from what others can see | Member lists and attendance follow the person's visibility choice (API-10, fixed under T20) | Inference from who attends a small community's events has not been assessed |
| The key is deleted or disabled | Deletion window of 7 to 30 days, an alert on key changes from bootstrap, automatic rotation | After the window the data is gone for good |

### Private addresses

A host may hold an event at home. The street address is the most dangerous single field in the system ([ADR 0023](../adr/0023-private-places.md)).

| Threat | Control today | Still open |
|---|---|---|
| A stranger learns the address from the event page, a link preview, search or a calendar file | Only an area name and a point rounded to about a kilometre are public. The address is its own encrypted column, bound to its event by the encryption context, decrypted only after the viewer check, and shown only to the host team and to people who are going or attended; calendar files and emails follow the same rule; list queries never load it (ADR 0023, `apps/api/src/events/private-place.ts`) | None known |
| Someone joins only to read the address | The address is revealed on joining an open event and on the host's approval otherwise; this is fixed, not a host option (ADR 0023). Blocks hide the event (API-3, T03) | A person who is going can still copy it. Accepted: they need it to attend |
| A staff member reads addresses with no reason | Staff routes need a staff role and a recent sign-in ([ADR 0054](../adr/0054-staff-session-limits-and-recent-sign-in.md)) | **Reads of a private address are not audited**: [SOC-APP-26](../compliance/gaps.md#app-tickets), waiting on an owner decision |
| The address reaches a process that should not hold it | The key policy lets the API and the worker (which sends the emails and calendar attachments) use the key for the purpose `event_private_place`, and nobody else (`infra/modules/environment/kms.tf`) | None known |
| It stays after it is needed | Cancelling the event deletes the row in the same transaction; deleting an account deletes the rows for every event the person hosted (ADR 0023) | A finished event keeps its address until the host's account is deleted. Retention periods are undecided (OQ-5, [SOC-APP-13](../compliance/gaps.md#app-tickets)) |

### Venue links

A venue that never signed up answers a booking request through a link in an email ([ADR 0049](../adr/0049-venue-booking-requests.md)).

| Threat | Control today | Still open |
|---|---|---|
| Someone guesses or replays a link and answers for the venue | 32 random bytes per link, only the SHA-256 stored, checked against the database, revoked by any answer, re-ask or ending (`apps/api/src/vendors/vendor-links.ts`) | None known |
| A mail scanner opens the link and "answers" | Opening changes nothing; only a form submit answers | None known |
| Outpost is used to email a stranger | Only staff add a venue's contact, after checking it by a route they found themselves; the method is audited and the address is kept out of the audit log | Anti-spam rules for venues that never signed up are not reviewed by counsel (OQ-20, UNVERIFIED) |
| The emails tell the venue more than it needs | The venue's cancel email never carries the event's title or a reason (ADR 0049); the request text is built in one place (`apps/api/src/vendors/request-text.ts`) | What a request email may contain has not been reviewed against this page |
| One address floods the link route | Each link is rate limited on its own token, because every venue page reaches the API from the web server's addresses | The WAF's per-address rule sees Vercel's addresses, not visitors ([infra/README.md](../../infra/README.md), WAF note) |
| A forwarded email gives a third party the link | The link is the only credential, by design | Accepted. The venue can only say yes, no or cancel; it sees no personal data |

### Staff console

Moderators and admins act on reports, look people up and manage venues from `/admin`.

| Threat | Control today | Still open |
|---|---|---|
| A normal account reaches a staff route | Roles are rows in the database, checked on every request by `RolesGuard`; a test keeps an inventory of every route and who may call it ([route inventory](../compliance/route-inventory.md), SOC-APP-15) | None known |
| A staff session is stolen or left open | Staff routes refuse a sign-in older than 12 hours, and suspending or removing content needs one within 10 minutes (ADR 0054, `apps/api/src/auth/recent-sign-in.ts`) | **No MFA for staff**: [SOC-APP-04](../compliance/gaps.md#app-tickets). `prompt=login` on the hosted pages is UNVERIFIED |
| Someone grants themselves a role | There is no route for it. Roles are granted by a command an operator runs with cloud administrator sign-in, audited ([staff-commands.md](../operations/staff-commands.md)) | The command line is kept in CloudTrail, so name people by username |
| A moderator acts against other staff, or "restore" revives a deleted account | API-4 and API-5 (T09) | See the review for status |
| Staff actions leave no record, or the record is altered | Append-only audit log; security events logged with ids only ([logging-events.md](../compliance/logging-events.md)) | Integrity and retention: [SOC-APP-07](../compliance/gaps.md#app-tickets) |
| Staff read more than the case needs | Nothing specific | Reads are not audited in general; only actions are |

### Photos

Profile, cover and community photos are public after a check; event recap photos are private to the people who were there (ADRs [0018](../adr/0018-photo-uploads-and-moderation.md), [0029](../adr/0029-photo-checks-in-the-worker.md), [0050](../adr/0050-event-recap-photos.md), [0059](../adr/0059-photo-reports-in-the-app.md)).

| Threat | Control today | Still open |
|---|---|---|
| A file that is not an image, or an image with a payload, is served from Outpost's domain | The upload link is locked to one key, size and type; the worker reads the real bytes, re-encodes, and only then copies to `public/`; CloudFront can read `public/` only (ADR 0029, `apps/api/src/media/image-bytes.ts`, `infra/modules/s3-media`) | None known |
| A photo carries GPS or device data | Re-encoding in the worker drops metadata (ADR 0029) | None known |
| Abusive or explicit images are shown | Rekognition moderation before anything is visible, failing closed (`apps/api/src/media/moderation.ts`) | **No Canadian Region offers the check,** so image bytes go to `us-west-2` for it, as the owner agreed on 2026-12-22 ([ADR 0063](../adr/0063-photo-checks-in-another-region.md)). Still open: the AWS opt-out policy and a line in the privacy notice |
| A recap photo is seen by someone who was not there | Stored outside the CDN path, read only through links signed for 15 minutes, never logged; audience decided by `wasThere` and the event's own visibility rules (ADR 0050, `apps/api/src/recaps/recap-access.ts`) | A signed link can be forwarded for its 15 minutes. Accepted |
| A person is in a photo they do not want | "I'm in this photo" take-down, instant for people who were there, with caps; reports and take-downs go through across a block (decided 2026-12-22) | None known |
| Photos outlive the account | Purge of the public object and the CDN copy on deletion and removal (WRK-1, T06; `apps/api/src/media/purge.ts`) | Retention of removed and reported photos follows OQ-5 |
| Upload links are farmed to store junk | A cap on open upload tickets and per-user limits (WRK-9, T11); a lifecycle rule on `uploads/` (INF-21) | None known |

## Threats that cut across flows

| Threat | Control today | Still open |
|---|---|---|
| Account takeover | Sign-in is Cognito's; no passwords in the app at launch ([ADR 0013](../adr/0013-sign-in-methods-at-launch.md)); refresh tokens revoked at sign-out (WEB-3, T13) | Until SES is set up the pool accepts passwords ([first-deploy.md](../operations/first-deploy.md), stage B). Threat protection is off for cost (T18) |
| Abuse of cost-bearing routes | Per-user and per-address limits (API-1, API-7; T01, T11); WAF on in staging and prod | The WAF's rate rule counts Vercel's addresses |
| A stolen pipeline credential | No long-lived keys; the apply role trusts only `deploy.yml` on `main` in a named environment; a permissions boundary on every app role (INF-1, INF-3; T05) | The policies have never met AWS. Prod's required reviewer is a GitHub setting ([SOC-ORG-02](../compliance/gaps.md#owner-tickets)) |
| A compromised dependency or base image | Scanning in CI, images pinned by digest ([ADR 0041](../adr/0041-security-scanning-in-ci.md), [ADR 0046](../adr/0046-base-images-pinned-by-digest.md)) | [SOC-INF-09](../compliance/gaps.md#infrastructure-and-ci-tickets), [SOC-INF-10](../compliance/gaps.md#infrastructure-and-ci-tickets) |
| Data lost or held to ransom | Backups, point-in-time recovery, locked audit trail ([ADR 0042](../adr/0042-log-retention-immutability-and-backups.md)) | Backups are in one Region and one account ([SOC-INF-01](../compliance/gaps.md#infrastructure-and-ci-tickets)); the cut-over to a restored database is not rehearsed ([SOC-INF-11](../compliance/gaps.md#infrastructure-and-ci-tickets)) |
| A phone is lost or shared | See the mobile review, sections 4 and 7 | [SOC-APP-21](../compliance/gaps.md#app-tickets), [SOC-APP-24](../compliance/gaps.md#app-tickets) |
| Plain http between the web server and the API on dev | Staging and prod refuse to plan without a certificate (INF-2, T04) | Dev is http until a certificate exists: test accounts only until then ([first-deploy.md](../operations/first-deploy.md), step 18) |

## The five gaps that matter most now

1. Staff have no MFA (SOC-APP-04).
2. Reads of a private home address are not audited (SOC-APP-26).
3. Photo checks send images to the US (agreed 2026-12-22); the AWS opt-out policy and the privacy notice's wording are still to do.
4. Disputes raise an alarm but are not recorded in the ledger, and Stripe fraud rules are not chosen (SOC-APP-17).
5. Recovery from a destroyed database has a rehearsed restore but no rehearsed cut-over (SOC-INF-11).
