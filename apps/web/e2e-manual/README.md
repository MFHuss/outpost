# Paid-flow browser click-through (manual, not in CI)

Drives the web app's paid-event screens in a real Chromium against a local stack
with the in-memory fake payment provider. It writes screenshots (desktop 1280 px
and phone 390 px) and a `findings.log` of what each screen said. It is a
verification aid: it asserts nothing, so read the log and the PNGs.

## Why one process

The fake provider keeps its state in memory (`apps/api/src/payments/provider/fake.ts`).
An API process and a separate worker process would each see a different provider,
so a card saved in the API would be unknown to the worker that places the hold.
`stack.mjs` therefore runs the API, the worker (outbox relay and the scheduled-job
poller) and a webhook pump in one process, as the e2e harness does. The fake never
POSTs its own webhooks, so the pump delivers them, signed.

Restarting the stack wipes the fake. Every user, card, payout account and event
made before the restart becomes unusable, so use a new `RUN` (below) after any restart.

## Run it

Prerequisites: Docker, Node 22+, pnpm, and a Playwright install (`PW_DIR` is a folder
with `node_modules/playwright`; this repo does not depend on Playwright, same as
`scripts/screenshots/`). Commands, from the repo root, in bash:

```bash
pnpm install --frozen-lockfile
pnpm turbo run build --filter=@outpost/api... --filter=@outpost/web...

# Postgres with its own name and port (local test credentials from docker-compose.yml)
docker run -d --name clk-pg -e POSTGRES_USER=outpost -e POSTGRES_PASSWORD=outpost \
  -e POSTGRES_DB=outpost -p 55432:5432 postgis/postgis:17-3.5
export DATABASE_URL=postgresql://outpost:outpost@localhost:55432/outpost
pnpm --filter @outpost/api db:deploy
pnpm --filter @outpost/api db:seed --dev

# API + worker + webhook pump, one process (API on 3101, control port on 3102).
# APP_URL must be the web origin, or the fake payout onboarding fails.
APP_ENV=local AUTH_MODE=local PORT=3101 LOG_LEVEL=warn \
CORS_ORIGINS=http://localhost:3100 APP_URL=http://localhost:3100 \
LOCAL_AUTH_SECRET=local-only-secret-0123456789abcdef0123456789 \
LOCAL_FIELD_KEY="$(node -e "console.log(Buffer.alloc(32,7).toString('base64'))")" \
FIELD_ENCRYPTION=local MEDIA_MODERATION=none PAYMENTS_PROVIDER=fake \
  node apps/web/e2e-manual/stack.mjs

# Web app on 3100 (separate shell)
API_URL=http://localhost:3101 APP_URL=http://localhost:3100 AUTH_MODE=local \
  pnpm --filter @outpost/web exec next start -p 3100

# The walk (separate shell). RUN makes the people unique; change it after a stack restart.
cd apps/web/e2e-manual
RUN=r1 PW_DIR=<folder with node_modules/playwright> OUT_DIR=./out node walk.mjs a a2 b c d2 w e g h
```

Phases: `a` payouts and price typing, `a2` create, publish and manage, `b` signed-out
view, sign-in, card, commit, leave, rejoin, `c` hold window, go/no-go, late joiner
(also covers `d` and most of `f`), `d2` fix-your-card and lapse on a second event,
`w` waitlist and offer, `e` 3-D Secure on a short-notice event, `g` host cancel on
a confirmed event, `h` chat link and payouts. Phases run in that order and share
`OUT_DIR/state.json` (it holds local test tokens; do not commit it).

## How time is moved

Jobs are not run by a clock here. The walk moves the event with SQL
(`events.starts_at`, `ends_at`, `go_no_go_at`, as the harness's `moveEvent` does) and sets
the event's `scheduled_jobs.run_at` to now. The worker's poller (every 2 s) runs it.
It needs the Postgres container name in `PG_CONTAINER` (default `clk-pg`).

## Limits

- 3-D Secure: with the fake the web app completes the check by itself right after
  "Count me in", so the "Finish the check (test)" button and the failure path are not
  reachable from the page. `stack.mjs` has a control port (`POST :3102/fail-action?pi=`)
  but it finds the payment already completed.
- Full-page screenshots at phone width show the fixed tab bar in the middle of the
  page. That is a screenshot artifact, not a layout bug.
- Server actions answer the browser with 200 even when the API refuses, so browser
  network capture misses most API failures. Check the stack's output for 4xx and 5xx.
- Event dates read oddly after `moveEvent` (a few hours from now). That is the walk's doing.
