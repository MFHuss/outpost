# ADR 0007: Launch in Calgary, 18+ only, under-18s phased in later

- **Status:** Accepted. The enforcement mechanism (Cognito pre-sign-up trigger) is superseded by [ADR 0011](0011-age-gate-in-the-api.md); the 18+ scope stands.
- **Date:** 2026-09-29

## Context

v1 considered launching in Toronto or Calgary, with accounts from age 13 and parental consent. Minors meeting strangers carries large safety and liability risk, adds App Store age-rating and consent work, and worries investors. Fahad wants to start adults-only and bring under-18 users in gradually.

## Decision

- **Launch city: Calgary.** Strategy in [../product/calgary-launch.md](../product/calgary-launch.md).
- **Adults only (18+) at launch,** enforced at sign-up (a date-of-birth check in a Cognito pre-sign-up trigger) and in the terms. Alberta's drinking age is 18, so no separate 19+ tier is needed at launch.
- **Under-18 support comes in stages after launch,** each with legal review. Possible order, to be decided:
  1. Family-*friendly* events: adults bring kids, and kids have no accounts. **Allowed at launch.**
  2. 16–17-year-olds with parental consent, **all-ages events only**, verified hosts, public venues.
  3. 13–15-year-olds, possibly through a parent-linked account.
- The **schema is built for this from day one:**
  - date of birth stored;
  - an age category on every event;
  - age checks in the API policy layer.

  Each stage then only turns something on; nothing needs redesigning.

## Consequences

- Much smaller safety, consent and legal scope for the MVP.
- Some audience (teens) is lost at launch, to be added deliberately.
- Each stage needs its own safety review, App Store rating check and privacy-policy update.
