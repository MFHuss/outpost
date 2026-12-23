# ADR 0065: Error reports from the web, API and worker with Sentry

- **Status:** Proposed (Fahad has not chosen Sentry yet; nothing is sent until a DSN is set)
- **Date:** 2026-12-22
- **Refines:** the "Sentry (errors, web and mobile)" line in [overview.md](../architecture/overview.md), [ADR 0027](0027-web-session-and-browser-hardening.md) (content security policy)

## Context

The API and worker log errors to CloudWatch, and an alarm counts them ([ADR 0043](0043-alarms-and-on-call-routing.md)). The Next.js server runs on Vercel, where a failed page is a log line nobody is told about, and an error in someone's browser leaves no trace at all.

Whatever collects these errors sees people using a product about where they go and who with. An error report usually carries the page address, request headers, cookies, the last clicks and the error's text. Here an address can be a secret link (`/venue/answer/<token>`), a query string can hold an invite, and an error's text can quote a name or a street address.

## Decision

**Sentry (sentry.io), off until a DSN is set.** The web reads `NEXT_PUBLIC_SENTRY_DSN` at build time; the API and worker read `SENTRY_DSN`. Without it the browser does not fetch the SDK, no client is made, the content security policy is unchanged and nothing is sent. A DSN that is set but mistyped stops the server at start.

**A report is built from an allow-list, not cleaned with a deny-list.** `safeEvent` in `packages/error-reporting` makes a new report from the parts below and drops everything else the SDK collected, so a field added by a later SDK version stays out too.

| Sent | Never sent |
|---|---|
| The kind of error (`TypeError`) | The page address, its query string, the referrer |
| Its message, only when it matches a short list of shapes written by the browser, Node, React or our own code. Anything else becomes "(message left out)" | Any other message text |
| Stack frames in our own build files: file, function, line, column. Others are marked `[other]` | Request or response headers, cookies, bodies, form fields |
| Server only: the route's pattern (`/e/[slug]`), the route type, Next.js's error digest | Ids of people, events or payments, names, emails, places, card details, tokens |
| A Node or Prisma code (`ECONNREFUSED`, `P2002`) and a 5xx status | Breadcrumbs, session replay, tracing, sessions, logs, screenshots |
| Environment name, time, a random report id, SDK name and version, source map ids | A person's IP address in the report (`infer_ip: never`) |

This is stricter than the [logging rules](../compliance/logging-events.md), which allow a person's id. The full message stays in our own logs; the digest finds the matching Vercel log line.

**A browser's report still travels from the browser to Sentry**, so Sentry's servers see the connection's IP address and browser type, as any site does. We ask Sentry not to store the address, and the project settings below repeat it.

**Expected errors are not sent:** any 4xx (not found, sign-in needed, rate limit), failed validation, Next.js's redirect and not-found signals, cancelled requests, thrown values that are not errors, and browser errors with none of our files in the stack (extensions, Stripe's script). The API and worker send exactly the errors that reach level 50 in the logs, the error alarm's own rule.

**Limits.** At most 10 reports per page load and 30 a minute per server process, so a loop or an outage does not use up the month's allowance.

**The plain clients, not `@sentry/nextjs` or `@sentry/node`.** The browser uses `BrowserClient` from `@sentry/browser` with no integrations; servers use `ServerRuntimeClient` from `@sentry/core`. As of 2026-12-22 Sentry's Next.js SDK supports Next.js 16 and our Node version, but by default it collects request headers, cookies, query strings and IP addresses ([data collected](https://docs.sentry.io/platforms/javascript/guides/nextjs/data-management/data-collected/)), wraps the build, and its server half sets up OpenTelemetry, which the API already does itself. Next.js's own `onRequestError` and `instrumentation-client.ts` hooks are enough.

**Content security policy.** `connect-src` gains the DSN's own host, never a wildcard.

**Source maps** are made only when `SENTRY_AUTH_TOKEN` is set. `apps/web/scripts/source-maps.mjs` uploads the browser maps after the build and then always deletes every map from the public files. A failed upload does not fail the deploy.

**Size** (production build, gzip, 2026-12-22). DSN unset: 0.5 KB more on a first load (273.4 to 273.9 KB on `/help`). DSN set: one more file of 24.6 KB, fetched after the page has started.

## Facts checked on 2026-12-22

- **Region:** United States (Iowa) or European Union (Frankfurt), chosen when the organisation is made and [not changeable later](https://docs.sentry.io/organization/data-storage-location/). No Canadian region. Account, organisation settings, audit logs and DSN keys may be kept in the US either way.
- **Retention:** errors 30 days on the free Developer plan, 90 days on Team and Business ([periods](https://docs.sentry.io/security-legal-pii/security/data-retention-periods/)).
- **Price:** the Developer plan is free: one user, 5,000 errors a month, email alerts, and it stops at the limit. Team is US$29 a month, or US$26 paid yearly ([pricing](https://sentry.io/pricing/)).
- **Terms:** a data processing addendum is accepted online ([DPA 5.1.0](https://sentry.io/legal/dpa/)). SOC 2 and ISO 27001 are listed on the pricing page; the reports were not read.

## Owner steps

1. Decide on Sentry, and on the region. Recommended: the EU, because it cannot be changed later and costs the same.
2. Make the organisation on the Developer plan and accept the data processing addendum. Make one web project and one API project per environment.
3. In the organisation's Security & Privacy settings: turn on "Prevent Storing of IP Addresses", keep the data scrubber on, and add the advanced rule `[Remove] [Anything] from [$user.geo.**]`. Sentry works out a rough location from the address [even when it does not store it](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/).
4. Put `NEXT_PUBLIC_SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_ENVIRONMENT` in Vercel ([infra/README.md](../../infra/README.md#vercel)) and `SENTRY_DSN` in the API and worker's secrets **at the same time**: the API's setting is what lists Sentry in a person's copy of their data. Terraform has no setting for that secret yet.
5. Add Sentry to the privacy notice before switching it on for real people ([vendor register](../compliance/vendor-register.md)).
6. Optional: `SENTRY_AUTH_TOKEN` (only the scope for uploading source maps), `SENTRY_ORG`, `SENTRY_PROJECT`, and `SENTRY_URL` for the EU.

## Consequences

- A failed page or a browser crash can be seen and alerted on. Grouping is by error and place in our code.
- Reports say where the code broke, not what the person was doing. Reproducing a fault can take longer; that is the price of not sending it.
- Server reports are not mapped to source: only browser maps are uploaded. Some server errors (a failed `fetch` in a page) have no stack; their route and code remain.
- One more company processes data outside Canada, if only an IP address and browser type in passing.
- The phone apps are not covered yet. They should use the same `safeEvent` rule.

## Alternatives

- **AWS only: CloudWatch RUM for browsers, CloudWatch Logs and alarms for the API.** RUM is available in Canada West (Calgary), so reports would stay in the region, with no new vendor, for US$1 per 100,000 events and 30 days' retention (AWS pages, 2026-12-22). Not recommended as the first step: it does not cover the web server on Vercel, its mobile SDKs are for native Android and iOS rather than Expo (UNVERIFIED), it is built to measure visits and sessions rather than to group errors, and browsers need AWS credentials or an open endpoint to write to it (UNVERIFIED). It is the choice if keeping everything in Canada matters more than one place for web, server and phone errors.
- **Reports sent through our own server (a tunnel).** Sentry would never see a visitor's IP address and the content security policy would not change. It adds a public endpoint that anyone can post to and a paid function call per report. Worth adding if the address becomes a concern.
- **`@sentry/nextjs` with options switched off.** Less code of ours, but the safe result then depends on every option staying off in every later version.
- **Self-hosted Sentry or GlitchTip in our AWS account.** Keeps the data in Canada, and adds servers and a database to run.
- **Nothing.** Vercel's logs keep a failed page for a short time, and browser errors stay unseen.
