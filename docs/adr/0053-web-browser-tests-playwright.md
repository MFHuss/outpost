# ADR 0053: Web browser tests with Playwright against the real stack

- **Status:** Proposed
- **Date:** 2026-12-16

## Context

The web app had unit tests (Vitest) and Storybook, but nothing drove it in a browser. The API e2e suites check the API alone. Paid flows span the web app, the API, the worker, the payment provider's webhooks and scheduled jobs, so the bugs that matter show up only when all of them run together. A manual click-through script (PR #56) showed this works locally with the fake payment provider.

## Decision

- **Playwright Test** (`@playwright/test`) runs the suite in `apps/web/e2e/`, Chromium only, with a desktop project (1280 px) and a phone project (390 px) that runs the specs tagged `@phone`. `@axe-core/playwright` checks the main pages; serious and critical violations fail unless they are in `e2e/support/axe-allowlist.ts` with a reason.
- **The real stack, in one process.** `e2e/stack.mjs` runs the built API, the worker (outbox relay, scheduled-job poller) and a webhook pump in one Node process with `PAYMENTS_PROVIDER=fake`, because the fake keeps its state in memory. Postgres is a real PostGIS container. `next start` serves the built web app. Playwright's `webServer` starts both.
- **A test-only control server** in `e2e/stack.mjs`, bound to 127.0.0.1 on the API port + 1, moves an event in time and runs its scheduled jobs now, then drains the outbox and webhooks. It lives only in the test harness, not in the API, so no deployed build can expose it.
- **Isolation by fresh data.** Each test makes its own people (unique emails), events and communities through the API, and signs in through the local sign-in page. Tests that look at shared lists (Explore) search for their own unique word. Tests run in parallel.
- **Copy from the locale file.** Selectors use roles and accessible names taken from `@outpost/i18n`, so copy edits do not break tests.
- **CI:** the `web-e2e` job in `.github/workflows/ci.yml` on every PR, with one retry, traces and screenshots uploaded on failure.

## Consequences

- A browser-level regression in the main flows fails the PR. The job adds a few minutes per PR (no CI minute limit since the repository is public).
- Real Stripe.js and 3-D Secure are not covered: the fake card entry stands in for them. Photo uploads are not covered (no S3-compatible storage in the job).
- The retry can hide a flaky test; a test marked flaky in the report counts as a bug to fix.

## Alternatives

- **Cypress:** also common, but weaker at several browser contexts in one test (host and guest side by side) and at parallel runs without a paid service.
- **Mocking the API in the browser:** faster, but would miss exactly the cross-service bugs this suite is for.
- **A test-only route in the API:** simpler to call, but would ship test code in the API image.
