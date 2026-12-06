# Plan review before M0

*Written 2026-09-29. Covers every file in `docs/` as of that date. Nothing here changes an accepted ADR; section 7 lists the new ADRs that would record each change if Fahad agrees.*

## 1. Verdict

The plan is coherent and the core technical choices hold up. The payment design (commit, then hold, then go/no-go) survives a check against Stripe's current documentation. The region choice is viable.

Three things need to change before building:

1. **Scope and order.** About 75 screens, about 50 tables and three platforms is too much for one person to reach by Q1 2027. The order also puts the riskiest and most distinctive work (vendor integrations, the payment saga) last.
2. **Five design conflicts** where two docs cannot both be true (section 3).
3. **Two product gaps in the money flow** that affect the central promise (section 4).

## 2. Facts checked on 2026-09-29

| Claim in the docs | Result | Source |
|---|---|---|
| Cognito is available in ca-west-1 | **Verified.** Available since 2024-07-10. | [AWS announcement](https://aws.amazon.com/about-aws/whats-new/2024/07/amazon-cognito-canada-west-calgary-region/) |
| EventBridge Scheduler is available in ca-west-1 | **Verified.** | [EventBridge feature availability](https://docs.aws.amazon.com/eventbridge/latest/userguide/feature-availability.html) |
| SES is available in ca-west-1 | **Likely, from a third-party list.** Confirm in the AWS console before M0. | [AWS Fundamentals](https://awsfundamentals.com/regions/service/amazon-simple-email-service-ses) |
| Card holds last about 5 to 7 days | **Verified, with one tighter number.** Visa merchant-initiated: 5 days, in practice **4 days 18 hours**. Visa customer-initiated: 7 days. Mastercard, Amex, Discover: 7 days. | [Stripe: place a hold](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method) |
| Holds placed at most 3 days before capture are safe | **Verified.** The margin on the shortest window is 1 day 18 hours. Store Stripe's `capture_before` in `payments.hold_expires_at` and never compute it locally. | Same |
| Separate charges and transfers work for a Canadian platform | **Verified.** The platform carries negative-balance and dispute liability. Funds reach the connected account only once the source charge's funds are available. | [Stripe: separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers) |
| AWS Activate credits cover year one | **Doubtful.** The self-serve Founders tier is about US$1,000. Larger amounts need an accelerator or investor affiliation. | [AWS Activate](https://aws.amazon.com/startups/lp/aws-activate-credits) |
| Vercel Hobby covers the MVP | **False.** Hobby is non-commercial only, and taking payments counts as commercial. Pro is required. | [Vercel Hobby plan](https://vercel.com/docs/plans/hobby) |
| NativeWind and Tailwind v4 share one token output | **Conflict.** Stable NativeWind v4 targets Tailwind v3. NativeWind v5 (Tailwind v4) is a release candidate. | [NativeWind v5](https://www.nativewind.dev/v5) |
| Square Bookings API reaches "many Calgary small businesses" | **Narrower than assumed.** Available in Canada, but each seller needs a paid Appointments Plus or Premium subscription for seller-level bookings. | [Square Bookings API](https://developer.squareup.com/docs/bookings-api/what-it-is) |

New fact, not in the docs: the **Retail Payment Activities Act (RPAA)**. The Bank of Canada's December 2025 policy says a marketplace is a payment service provider if it receives funds in a bank account it owns or controls. It is likely out of scope if third-party providers carry the payment chain end to end and funds never pass through the marketplace's own bank account. Outpost's funds would sit in its Stripe platform balance, which leans toward out of scope. **UNVERIFIED for Outpost's exact flow; add to the lawyer's list.** Source: [Bank of Canada supervisory policy](https://www.bankofcanada.ca/2025/12/supervisory-policy-for-online-marketplaces/).

## 3. Design conflicts to resolve

### 3.1 "No NAT gateway" conflicts with Lambda workers

Workers need Postgres (inside the VPC) and Stripe, Twilio and Expo (on the internet). A Lambda function attached to a VPC has no public IP, so it reaches the internet only through a NAT gateway.

**Recommendation:** run the worker as a second Fargate service in a public subnet, from the same image as the API (ADR 0003 already defines the second entry point). Keep Lambda for work that needs no database, such as image resizing. The outbox relay runs as a polling loop inside the worker service. Nothing in the docs says where it runs today.

### 3.2 The 18+ gate cannot live in a Cognito pre-sign-up trigger

- Google and Apple sign-ins do not supply a date of birth.
- The screen inventory asks for the date of birth (1.4) after sign-up (1.2) and code verification (1.3).

**Recommendation:** enforce the gate in the API. A new user row starts as `pending_onboarding` and can do nothing until a date of birth passes the check. A failed check deletes the Cognito user. This needs an ADR that amends 0007.

### 3.3 Two SMS providers

Cognito sends phone codes through AWS's own SMS service, not Twilio. The plan lists Twilio for "SMS and phone verification".

**Recommendation:** drop phone sign-in at launch. Offer email code, Google and Apple. Use one provider for the few transactional texts (hold failed, waitlist offer). This removes a cost, a sender registration task and an abuse vector.

### 3.4 State machines disagree

- `payments.md` has `hold_pending`; `data-model.md` does not.
- `data-model.md` says transitions happen only in workers, but the commit transaction runs in the request, and short-notice events place the hold at commit with the customer present.
- The go/no-go check should count participants with a **successful hold**, not `committed_count`. Neither doc says which.
- Capturing N holds is not atomic. The docs need a rule for a capture that fails after the event is declared confirmed.
- The edit screen locks moving go/no-go earlier. Moving it **later** after holds are placed can push capture past the hold's expiry, so that must lock too.

**Recommendation:** make `data-model.md` the single source for both state machines and have `payments.md` link to it. State the rule as: user-initiated transitions run in the request transaction; time-driven and provider-driven transitions run in workers.

### 3.5 NativeWind and Tailwind versions

Decide between NativeWind v5 (release candidate) and Tailwind v3 on mobile. Style Dictionary generates a theme per platform, so different Tailwind majors on web and mobile are workable. Decide at M0, since it shapes the token build.

## 4. Product gaps in the money flow

### 4.1 The host still fronts the money

The pitch says hosts are never out of pocket. The design pays out after the event plus a dispute buffer. A hockey organizer pays for ice when booking, often weeks ahead. Under the current design they are guaranteed repayment but still front the cash, unless the venue is paid directly through an integration.

Options:

| Option | Effect | Risk |
|---|---|---|
| Pay out at confirmation for verified hosts with history | Host fronts money for days, not weeks | A host who takes the money and cancels leaves Outpost covering refunds |
| Pay out at confirmation up to a cap, remainder after the event | Limits exposure | More ledger cases |
| Keep the post-event payout and change the claim to "you always get paid back" | Simple and honest | Weaker pitch |

This is the most important open product decision. It needs an ADR and it belongs in the manual phase's interview questions.

### 4.2 GST is missing from the data model

No table has a tax column. If Outpost is the merchant of record and registers for GST, the all-in price, the ledger and receipts need tax amounts. Add nullable tax fields now so the accountant's answer does not force a migration across payment tables.

### 4.3 Smaller gaps

- **Roles.** ADR 0004 says roles live in the database. No table or column holds them, and the admin console needs them.
- **Sensitive data leaks through joins.** ADR 0008 encrypts declared identity interests. Following a faith community or attending an identity-tagged event stores the same information in plain rows. Write a threat model that says what the encryption protects against (a leaked snapshot, a curious operator) and what it does not.
- **Web sessions.** Server-rendered logged-in pages need a cookie session. Tokens in browser storage are readable by injected scripts. No doc decides this.
- **Data residency.** Vercel, Stripe, Sentry, PostHog and Expo push process data outside Canada. "Hosted in Calgary" is true only of the database and API. Alberta PIPA's notice rules for foreign service providers are UNVERIFIED.

## 5. Scope and sequencing

### 5.1 Size

Estimate, not a measurement: M0 to M5 as written is 8 to 10 months of full-time solo work. The docs target an MVP in Q1 2027, which is 3 to 6 months away. Each screen is built twice because UI components are per platform (ADR 0002).

### 5.2 Recommended order

| Change | Reason |
|---|---|
| **Build web first through M3.** Keep the Expo shell and sign-in from M1 so the pipeline is proven. Mobile catches up after payments work on the web. | The shared link on the web is the growth loop. It halves UI work during the riskiest milestones and avoids store review delays. |
| **Start a vendor connector spike alongside M2.** Build the connector interface, the manual connector and one sandbox connector. | Integrations carry the most technical risk. In the current plan they arrive at M5 and later. |
| **Cut from the first build:** custom map tiles, Rive animations, crews, related communities, "open to plans", right-to-left snapshot tests. | Each is sensible. Together they delay the first real event. None is needed by a founding host. |
| **Run one always-on environment until M3.** Create staging on demand with `terraform apply` and destroy it after. Create prod at M5. | Three always-on environments cost about US$150 to 285 a month against about US$1,000 of credits. Building and destroying an environment on demand also proves the Terraform is complete. |

### 5.3 The manual phase is the critical path

Phase 0 runs October to December 2026, which is now. It is the only work that tests whether the product should exist. It should not wait on M0.

## 6. Operational gaps

The plan is strong on choices and ADRs. These are missing and should each get a short doc before M5:
- service level objectives;
- recovery point and recovery time targets;
- a threat model;
- runbooks;
- a deployment and rollback strategy.

Each milestone should also end with a published write-up ([build-plan.md](build-plan.md#write-ups)).

## 7. ADRs to write if these recommendations are accepted

| # | Title | Relation | Status |
|---|---|---|---|
| [0010](adr/0010-web-first-through-m3.md) | Web first through M3; mobile follows | Amends the build plan | Accepted |
| [0011](adr/0011-age-gate-in-the-api.md) | Age gate enforced in the API during onboarding | Supersedes part of 0007 | Accepted |
| [0012](adr/0012-workers-on-fargate.md) | Workers on Fargate; Lambda only for work with no database access | Refines 0003 and 0006 | Accepted |
| [0013](adr/0013-sign-in-methods-at-launch.md) | Sign-in methods at launch and one SMS provider | Supersedes part of 0004 | Accepted |
| [0014](adr/0014-host-payout-timing.md) | Host payout timing | Refines 0005 | Accepted |
| [0015](adr/0015-public-repository.md) | Repository visibility and licence | New | Accepted |
| — | Environment strategy and cost ceiling | Refines 0001 | Not written |
| — | Web session handling | New | Not written |
| — | Region: ca-west-1 confirmed, with the evidence | Refines 0001 | Not written (SES still to confirm) |

## 8. Decisions made by Fahad on 2026-09-29

1. Web first through M3: **yes.**
2. Host payout timing: **capped early payout** for trusted hosts.
3. Repository: **public, all rights reserved.**
4. Phone sign-in at launch: **dropped.**
5. Age gate in the API and workers on Fargate: **accepted.**

## 9. Second audit

*Run 2026-09-29 after the decisions in section 8 were folded into the docs.*

### 9.1 Checks run

| Check | Result |
|---|---|
| Every relative link and heading anchor in every doc | 0 broken |
| Public docs linking to private material | 0 |
| Ignore rules, tested in a throwaway repository | Private material, secrets, Terraform state and variable files are all excluded |
| Stale terms (phone sign-in, Twilio, Cognito triggers, Lambda workers, Vercel Hobby) | Found in the system diagram, the screen inventory and both state machines; fixed |

### 9.2 New findings

| # | Finding | Status |
|---|---|---|
| 1 | **Early payout arrives too late under the default go/no-go.** Captured funds settle about 3 business days after capture in Canada ([Stripe support](https://support.stripe.com/questions/default-payout-speeds-in-europe-and-canada)). With go/no-go 48 hours before the event, the early payout lands after it. ADR 0014 only helps when go/no-go is a week or more ahead. | Recorded in `payments.md`; open question |
| 2 | **No host qualifies for early payout at launch.** The rule needs completed paid events, and every founding host starts at zero. | Open question |
| 3 | **Real events would run before any safety tooling exists.** Payments ship in M3; report, block and the admin console are in M4 and M5. | Proposal added to the build plan |
| 4 | **"Identity verified" pointed at a feature that ships in M5.** Stripe Connect onboarding already verifies identity and is available in M3. | Fixed in `payments.md` |
| 5 | **Four decisions block M0** and had no owner or date: region, environment strategy, NativeWind version, web sessions. | Listed in the build plan |
| 6 | **The scope cuts were never confirmed,** yet the build plan presented them as decided while `vision.md` and `social-model.md` still listed crews and related communities in the MVP. | Build plan now marks them proposed |
| 7 | **The screen inventory did not reflect web first.** Its milestone column implied both platforms at once. | Note added |
| 8 | **State machines disagreed** (section 3.4). | Fixed: one definition in `data-model.md` |
| 9 | **Roles had no table.** | Fixed: `user_roles` added |
| 10 | **The cost estimate omitted public IPv4 addresses and WAF.** | Added; about US$75 to 140 per environment, UNVERIFIED |
| 11 | **Timeline.** The launch plan still says founding hosts get the MVP in Q1 2027. Under web first, M0 to M3 plus the safety set is the earliest real release. No date is committed anywhere. | Open: set a target once M0 is done and the pace is known |

### 9.3 Still unresolved from the first review

- Tax columns (waiting on the accountant).
- Threat model for sensitive data that leaks through joins (section 4.3).
- Data-residency wording (section 4.3).
- Service level objectives, recovery targets, runbooks and a rollback strategy (section 6).
