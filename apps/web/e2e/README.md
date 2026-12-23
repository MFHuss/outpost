# Web browser tests (Playwright)

The web app in Chromium against the real API, worker and Postgres, with the fake
payment provider. Decision and trade-offs: [ADR 0053](../../../docs/adr/0053-web-browser-tests-playwright.md).
CI runs it as the `web-e2e` job.

## Run it locally

From the repo root, in bash:

```bash
pnpm install --frozen-lockfile
pnpm turbo run build --filter=@outpost/api... --filter=@outpost/web...
pnpm --filter @outpost/web exec playwright install chromium

# A Postgres of its own (local test credentials, as in docker-compose.yml)
docker run -d --name outpost-e2e-db -e POSTGRES_USER=outpost -e POSTGRES_PASSWORD=outpost \
  -e POSTGRES_DB=outpost -p 55441:5432 postgis/postgis:17-3.5
export DATABASE_URL=postgresql://outpost:outpost@localhost:55441/outpost
pnpm --filter @outpost/api db:deploy
APP_ENV=local pnpm --filter @outpost/api db:seed --dev   # --dev adds the sample venues the tests use

pnpm --filter @outpost/web e2e                       # everything
pnpm --filter @outpost/web e2e paid --project=desktop # one file, one project
```

Playwright starts `e2e/stack.mjs` (API on 3101, control on 3102) and `next start`
(3100). Rebuild after changing app code: the suite runs the built apps.
Override the ports with `E2E_API_PORT` and `E2E_WEB_PORT`.

## Layout

- `support/api.ts`: set-up through the API (people, events, cards, communities) and the stack's control calls (`moveEvent`, `runJobs`, `drain`). Set-up sign-in tokens come from the control port (`token`), so they don't use up the API's limit of 120 signed-out requests a minute per IP, which the browser's own sign-ins share.
- `support/fixtures.ts`: `test` with `me` (a fresh signed-in person on `page`), `pageFor(person)` (another person's page), `checkA11y`, `checkA11yLightDark` (axe in light, then dark, without a reload, so an
  open sheet or an error is checked as it is; the dark run's label ends in `-dark`),
  `eventually` (reload until an assertion holds).
- `support/pages.ts`: form helpers (`fillDate`, `pickDate`, `pickPlace`) and `tRe` (a locale message as a pattern).
- `support/policies.ts`: made-up policy texts and `publish`, for `policies.spec.ts` only. A published
  policy asks everyone, so that spec is a project of its own (`policies`) that runs after the others. To
  run it alone: `pnpm --filter @outpost/web e2e --project=policies --no-deps`.
- `support/axe-allowlist.ts`: known accessibility violations, each with a reason.

## Rules for new specs

- Make your own data per test; never rely on another test's. On shared lists, search for a unique word.
- Set up through the API what the test is not about. Use the browser for the screen under test.
- Select by role and accessible name, with names from `@outpost/i18n` (`t('event.commit')`).
- No fixed sleeps. Use web-first assertions, or `eventually` after a job or webhook.
- Don't assert dates or times: the server renders Calgary time.
- Tag a test `@phone` to run it at phone width too.
- A test that finds a product bug is marked `test.fixme` with a one-line reason, and the bug is reported.
