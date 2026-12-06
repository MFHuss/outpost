# Outpost workspace

Outpost is an app for creating and finding events, with vendor integrations and a light social layer (no chat). It launches in Calgary on web, iOS and Android. Start with `README.md` for the documentation map.

## Status

**Building (as of 2026-09-30).** Fahad said to build on 2026-09-30. M0 and M1 code runs locally; nothing is deployed, because the AWS, Stripe and other accounts don't exist yet. Progress is tracked in `docs/build-plan.md#progress`. Alongside code, keep:
- folding new information into `docs/`;
- writing an ADR in `docs/adr/` for each settled decision (mark ones awaiting Fahad's confirmation as Proposed);
- keeping `docs/open-questions.md` current.

## Owner context

When choosing tools, prefer the **industry-standard** option, and AWS-native where that's reasonable. Keep the core portable (Postgres, containers, OpenAPI, OpenTelemetry).

Further owner context lives in the private companion repository and is loaded when present:

@private/context.md

## Conventions

- **ADRs:** `docs/adr/NNNN-kebab-title.md`, using the sections Context / Decision / Consequences / Alternatives. Never rewrite an accepted ADR. Supersede it with a new one and link both ways.
- **Docs record decisions and reasons,** not chat transcripts. Date anything that could go stale (e.g. "as of 2026-09-29").
- **Mark third-party facts** you haven't checked against the vendor's docs as **UNVERIFIED**. This applies especially to Stripe, Cognito, booking-platform APIs and pricing.
- **`private/reference/original/` is read-only history.** The v1 spec there is superseded by `docs/` wherever the two disagree.
- **Never fake a state** (a Taggr lesson): the UI must not show integrations, counts or social proof that aren't real.
- **Secrets never go in docs or this file.**
- **The repo is public ([ADR 0015](docs/adr/0015-public-repository.md)).** `private/` is a separate private git repository nested in this checkout, and `.gitignore` keeps it off the public one. Public docs must not link to, quote or restate anything in it.
- **No "AI look" ([docs/design/design-system.md](docs/design/design-system.md)):**
  - **Never use em dashes (—) in user-facing copy** (UI strings, emails, landing page, store listings, sample copy in docs).
  - Avoid AI-typical words (seamless, elevate, unlock, empower, effortless, delve, journey, curated).
  - No emoji as icons or in headings.
  - Don't ship any component library's default theme; don't use Inter / Geist or purple gradients.
  - Use real Calgary-style content in mockups.

## Lessons carried over from Taggr

- Heavy or async work never runs on the web server process. Use workers fed by a durable queue.
- Plugins go behind one interface plus a registry (vendor connectors work this way).
- Name environments after what they are (dev / staging / prod). Taggr's staging stack being called `dev` caused real mistakes.
- Take a restore point (DB snapshot plus a git tag) before risky migrations.
- The prototype is the spec: rebuild its structure; don't re-skin old screens to look like it.
