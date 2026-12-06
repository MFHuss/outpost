# ADR 0010: Build web first through M3; mobile follows

- **Status:** Accepted
- **Date:** 2026-09-29

## Context

The build plan had every screen shipping on web and mobile in the same milestone. UI components are written per platform ([ADR 0002](0002-client-stack.md)), so each screen is built twice. The [plan review](../plan-review-2026-09-29.md#5-scope-and-sequencing) estimated M0 to M5 at 8 to 10 months of solo work against a Q1 2027 target.

The shared event link that works on the web without the app is the main growth channel ([vision.md](../product/vision.md#core-loop)). A working paid event is needed as early as possible.

## Decision

- **M1 is unchanged.** The Expo shell, sign-in and the EAS build pipeline ship in M1, so the mobile path is proven end to end.
- **M2 (events core) and M3 (payments) are built on web only.** The web app is responsive and is tested at phone widths.
- **A mobile catch-up milestone (M3b)** follows M3 and brings the M2 and M3 screens to the Expo app.
- **M4 onward** ships on both platforms together.
- Shared packages (`api-client`, `validation`, `design-tokens`) are built from M0 as planned, so the catch-up reuses all logic and only adds native screens.

## Consequences

- The first real paid event is reached sooner, and store review cannot delay it.
- Founding hosts in the early phase use the web app on their phones. Push notifications are not available to them until M3b; email covers the gap.
- The API contract is proven by one client before the second one is written, so fewer breaking changes reach mobile.
- Risk: web-only habits leak into shared packages. The M1 mobile shell stays in CI (typecheck and build) to catch this.

## Alternatives considered

- **Web and mobile together (the original plan):** mobile never lags, but the riskiest milestones take about twice the UI work.
- **Web only until beta, no Expo shell:** fastest, but store accounts, build signing and deep links would be first tested late, where surprises cost the most.
