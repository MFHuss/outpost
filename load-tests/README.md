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
APP_ENV=local pnpm --filter @outpost/api db:seed -- --dev     # Calgary city, tags, sample venues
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



Results are logged at the bottom of this page.

### Results log

**2026-12-06, GitHub Actions, `ubuntu-latest`** (a GitHub-hosted runner, shared; its exact CPU and memory were not recorded, so treat as a few shared vCPUs). Node 22, PostGIS 17 service container, API started with `pnpm start`, k6 on the same machine, `--local-ips=127.0.0.2-127.0.0.250`. Run [47713757664](https://github.com/MFHuss/outpost/actions/runs/47713757664) (explore, event page, home, join race; 2 minute holds) and run [47715277369](https://github.com/MFHuss/outpost/actions/runs/47715277369) (home again, 1 minute hold, after the fix below). Dataset: 20 to 40 Calgary events, a few dozen people. This is a tiny dataset, so the read paths are being measured on warm, small tables.

| Script | Load | p95 | p99 | Errors | Verdict |
| --- | --- | --- | --- | --- | --- |
| explore | 40 requests/s, 2 min | 10.0 ms | 14.4 ms | 0% | pass |
| event-page | 60 requests/s, 2 min | 10.5 ms | 15.2 ms | 0% | pass |
| home (second run) | 60 people, 1 request pair per 2 s each, 1 min | 52.7 ms | 82.3 ms | 0% | pass |
| join-race | 200 people at one 20-spot event | 1.29 s (join) | not set | 0 unexpected | pass: 20 going, 180 `event_full`, page shows 20 of 20 |

What these do and do not show:

- The capacity rule held: 200 simultaneous joins gave exactly 20 spots. Joins are slow-ish (p95 1.29 s) because they queue on one row lock by design; the threshold is 1.5 s.
- The read numbers are far under the thresholds, which says the thresholds are loose for this data size, not that the queries scale. Re-run with thousands of events before believing them.
- The first home run **failed** (79% of requests got `429`). The script looped with no pause, so each virtual user hit the 120 requests a minute per IP limit. That was the script's fault, not the API's; it now has think time. The home result above is from the corrected script.
- Nothing here predicts AWS. Different CPU, network and database sizes will change every number.
