# ADR 0035: Calgary stays on UTC-6, even on devices with old time zone data

- **Status:** Accepted (Fahad accepted it on 2026-12-11)
- **Date:** 2026-12-11
- **Related:** [data-model.md](../architecture/data-model.md), [ADR 0006](0006-async-and-scheduling.md) (scheduled jobs)

## Context

Alberta stopped changing its clocks: Calgary stays on UTC-6 all year, and the 8 March 2026 change was the last one. Fahad confirmed this on 2026-12-11. The IANA time zone database has it from release 2026c ([NEWS](https://data.iana.org/time-zones/tzdb/NEWS), checked 2026-12-11).

Outpost stores UTC instants and converts with the zone name `America/Edmonton`, so each conversion is only as good as the time zone data of whatever runs it. Servers can be upgraded. Phones and browsers use their own copy, which on an older device can stay wrong for months or for good. With the old rules, every time from 1 November 2026 to the next March comes out an hour early, and a time typed in on such a phone is stored an hour late.

## Decision

1. **The API sends each event's wall-clock time.** Event responses carry `startsAtLocal` and `endsAtLocal` (`2026-12-03T18:30:00-06:00`) next to the UTC `startsAt` and `endsAt`. Web and mobile show these as written: they format the digits in UTC, so no zone rules on the device are involved. If a government changes the rules again, upgrading the server is enough for event times, with no app release.
2. **The shared time helpers pin Alberta's rule.** `packages/validation/src/time.ts` treats `America/Edmonton` as UTC-6 from 8 March 2026 without asking Intl. Earlier instants still go through Intl. This covers what has no server-sent local time: converting the time a host types (the mobile app does that on the phone), "today" and "this weekend", and timestamps in lists.
3. **Servers must have current data anyway.** Node is pinned to 22.23.5 in `.nvmrc` and the API image. `scripts/check-tzdata.mjs` fails CI, the web deploy build and the image build if Intl puts Calgary at UTC-7 in December 2026. The API and worker refuse to start in production on such data. The web server only logs it: its host chooses the Node patch release (UNVERIFIED for Vercel), and its pages come out right either way because of points 1 and 2.
4. **Calendar files stay in UTC.** `DTSTART` and `DTEND` end in `Z`, so a calendar app needs no zone rules to get the instant right. A `VTIMEZONE` block was rejected: an app that knows the zone name may use its own old rules instead.

Checked, no change needed: reminders and other scheduled jobs are offsets from the UTC start, and their EventBridge schedules are in UTC; the seed stores only the zone name. Emails use the shared helpers.

## Consequences

- A weekly 6:30 p.m. series keeps both its wall-clock time and its UTC time (00:30) all year.
- On a phone with old data, the phone's own clock and calendar app can still show an hour earlier than Calgary time. The instant they hold is correct.
- "Until tonight" in "open to plans" is worked out from the device's own clock, so on such a phone it ends an hour late.
- If Alberta changes its rule again, the pinned entry has to be updated, and installed apps keep the old one until they update. Event times still follow the server.
- No stored data needs fixing: nothing has been deployed. A local database with winter events created under the old rules should be reseeded.
- Only Calgary is pinned. Manitoba and the Northwest Territories changed too (tzdata 2026d and 2026e); revisit before launching a city there.

## Alternatives considered

- **Trust the device's data.** No code, but wrong times on older phones, which is the thing to avoid.
- **Ship a time zone library or polyfill with its own data** (for example `@formatjs/intl-datetimeformat`). Adds weight to both clients and still goes stale between app releases.
- **Only the server-sent local time.** Leaves the mobile create form converting with old rules.
- **Send wall-clock times to the API and convert there.** Right in the long run if Outpost adds more cities, but it changes the create and edit contract; the pinned rule covers the one city for now.
