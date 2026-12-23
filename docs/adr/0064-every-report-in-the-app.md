# ADR 0064: Reports on people, events and communities are filed in the app

- **Status:** Proposed (awaiting Fahad's confirmation)
- **Date:** 2026-12-22
- **Changes in part:** [ADR 0021](0021-mobile-m4-screens-in-the-app.md), which left reports (10.1) on the web.
- **Extends:** [ADR 0059](0059-photo-reports-in-the-app.md), which put photo reports in the app and said a later ADR would move the others.

## Context

The app shows profiles, events, communities and announcements written by other people, but until now only a photo could be reported from it. The other screens did not even link to the web's form, and the web would have asked for a second sign-in ([ADR 0016](0016-web-session-handling.md)). Someone harassed in the app had no way to say so from it. Both app stores are also understood to ask for reporting and blocking inside an app that shows people's content (Apple's guideline 1.2 and Google Play's user-generated content policy, UNVERIFIED: check the current texts before submission).

## Decision

The app's report sheet (`apps/mobile/src/components/report-sheet.tsx`) now takes every target the API does. `ReportButton` opens it from the places the web offers it:

- a person's page, unless it is your own;
- an event page, unless you host it or it is a draft;
- a community page and each of its announcements, unless you host the community.

All of them need a session, as on the web. The reasons are the web's, in the web's order (`reasonsFor` in `src/lib/report-reasons.ts`). "Shows someone who didn't agree" is offered for events and photos only, because the API refuses it elsewhere. Once a report is in, the thank-you takes the button's place until the screen is left. Sending the same report again makes no second one: the API keeps one open report per person and target.

**Block stays where the web has it:** on the person's page, above Report. The report sheet does not offer it, for the reason ADR 0059 gives.

## Consequences

- No report needs the website any more. The reasons live in three places (the API, the web and the app) and must stay in step.
- Someone who blocks a person first no longer sees Report on that person's page, as on the web: a blocked person's page shows only the way to unblock. Reporting first and then blocking works.

## Alternatives considered

- **Link to the web's form.** Rejected: a second sign-in stands between a person and a safety report.
- **Offer block at the end of a report.** Left out for now to match the web. It would suit a report on a person, and could be added to both together.
