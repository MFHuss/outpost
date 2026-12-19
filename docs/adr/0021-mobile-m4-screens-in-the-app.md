# ADR 0021: Build the M4 social screens in the Expo app

- **Status:** Accepted (Fahad accepted the proposals on 2026-12-11)
- **Date:** 2026-12-06
- **Changed in part by:** [ADR 0059](0059-photo-reports-in-the-app.md) (reports on recap photos, and `photo_consent` reports on an event, are filed in the app)

## Context

[ADR 0010](0010-web-first-through-m3.md) says M4 onward ships on web and mobile together, but the M4 code (people, saves, crews, communities, Home, invites, privacy, blocks) landed on the web and in the API first. The app's inbox listed those notifications and opened nothing for them. [Open questions](../open-questions.md) asked whether to build the screens in the app or to link out to the web.

Linking out has a cost here: the web keeps its own cookie session ([ADR 0016](0016-web-session-handling.md)), so every hand-off from the app asks people to sign in again, and a shared session needs a token hand-off that hasn't been designed.

## Decision

Build the M4 screens in the app, using the existing typed client and TanStack Query hooks. The owner approved this on 2026-12-06, and it is easy to undo (the screens are separate routes).

Built: Home feed (2.1), open to plans (2.2), invite friends (4.10), after the event (4.13, 7.2), communities with follow, ask to join, members, host tools and announcements (6.1, 6.2, 6.4 requests and roles, 6.5), create community (6.3), people and crews (7.1, 7.3, 7.4), privacy and blocked (9.2, 9.7), and block (10.2).

Left on the web for now:

- **Community cover photos and community settings (6.4 edit).** The app has no photo upload yet. "Community settings" opens the web.
- **Choosing private identity interests (1.8, 9.2).** The app shows them and can delete them; picking and consent stay on the web, where the consent text lives.
- **Reports (10.1)**, which is M5.
- **Manage event (5.8, 5.9).** Unchanged from the M3b decision.

Route paths match the web's (`/u/<username>`, `/c/<slug>`, `/c/<slug>/members`), so the paths the worker puts in pushes open the right screen. The few that differ (`/you/settings`, `/you/people`, `/e/<slug>/manage`) are mapped in `appPath()`, and web-only pages open nothing.

## Consequences

- Mobile now trails the web only on the items above. The inbox opens a screen for every notification except the account warning.
- Each rule that decides what a screen shows (who may invite, who may remove a member, when "open to plans" ends) is a pure function in `src/lib/social.ts` or `event-state.ts` with tests, so it can't drift from the web without a failing test.
- The app does not yet have end-to-end coverage. Like the rest of the app, these screens have only been type-checked, linted, unit-tested and bundled, not run on a simulator or phone.

## Alternatives considered

- **Link out to the web for all of it.** Least work, but a second sign-in at every tap, and the web pages aren't built for a phone-first flow inside the app.
- **Build only Home and the inbox targets.** Smaller, but friends could not be saved back or blocked from the phone, which are the actions the notifications ask for.
