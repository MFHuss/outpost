# Load tests (k6)

Scripts for the four paths that decide whether the launch holds up. They run against any Outpost API that has `AUTH_MODE=local` (local development, or the API started inside a GitHub Actions job). They cannot run against a deployed `dev`, `staging` or `prod` stack, because those refuse local auth ([env.ts](../apps/api/src/config/env.ts)).

| Script | Path | What it checks |
| --- | --- | --- |
| [explore.js](explore.js) | `GET /v1/explore` (five filter shapes: none, tag, distance, text, date window) | p95 < 400 ms, errors < 1% at 40 requests a second |
| [event-page.js](event-page.js) | `GET /v1/events/by-slug/:slug`, signed out | p95 < 250 ms at 60 requests a second |
| [home.js](home.js) | `GET /v1/home` and `/v1/explore/for-you`, signed in, one person per virtual user | p95 < 500 ms with 40 people ([ADR 0020](../docs/adr/0020-home-feed-computed-on-read.md)) |
| [join-race.js](join-race.js) | `POST /v1/events/:id/participation` from 200 people at once on a 20-spot event | exactly 20 succeed, the rest get `409 event_full`, the event page agrees afterwards |

The thresholds are first guesses, set before any run. They are not an SLO, and they should change once real numbers exist.

## Run on your machine

You need [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), Postgres with PostGIS (`docker compose up -d db`), and the API built and seeded:

```sh
pnpm --filter @outpost/api build
pnpm --filter @outpost/api db:deploy
pnpm --filter @outpost/api db:seed -- --dev     # Calgary city, tags, sample venues
APP_ENV=local AUTH_MODE=local LOCAL_AUTH_SECRET=<32+ characters> \
  MEDIA_MODERATION=none LOG_LEVEL=warn pnpm --filter @outpost/api start
```

Then, from the repository root:

```sh
k6 run --local-ips=127.0.0.2-127.0.0.250 -e BASE_URL=http://127.0.0.1:3001 load-tests/explore.js
```

Each script seeds its own data in `setup()` (a host, Calgary venues and 20 to 40 events), so they can run in any order and repeat on the same database. They leave that data behind. Use a throwaway database.

Options (set with `-e NAME=value`): `BASE_URL`, `RATE` (requests a second for explore and the event page), `VUS` (home), `HOLD` (steady time, default `2m`), `SEED_EVENTS`, `SPOTS` and `PEOPLE` (join race).

### Why `--local-ips`

The API limits each client IP to 120 requests a minute ([app.module.ts](../apps/api/src/app.module.ts)). From one address k6 would measure that limit, not the app: you would see a wall of `429` responses within seconds. `--local-ips` gives virtual users different source addresses. This works on Linux, where all of `127.0.0.0/8` is local. It does not work on Windows or macOS without adding loopback aliases yourself, and it is UNVERIFIED that k6 accepts this range syntax in every version; check `k6 run --help`.

`setup()` runs from one address, so it paces itself (`SEED_PAUSE_S`, default 0.55 s) under the limit. Seeding takes about a minute.

This means the tests do **not** exercise the per-IP throttle. That is a separate, deliberate protection, covered by the API's own tests.

## Run in GitHub Actions

[`load-test.yml`](../.github/workflows/load-test.yml) is manual (`workflow_dispatch`). It starts PostGIS as a service, builds, migrates and seeds the API, starts it on the runner, and runs the scripts one after another. Results land in the job summary, and the k6 summary JSON plus the API log are uploaded as the `k6-results` artifact.

```sh
gh workflow run load-test.yml --ref <branch> -f scripts=all -f hold=2m
```

A GitHub-hosted runner has a few shared CPUs. The API, Postgres and k6 all run on it, so treat the numbers as a floor for correctness and a rough ceiling for speed, never as capacity planning for AWS.

## Results

See [Results](#results-log) below. Each entry says what machine and setup produced it.

### Results log

No runs recorded yet.
