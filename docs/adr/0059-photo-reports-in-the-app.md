# ADR 0059: Reports on photos are filed in the app

- **Status:** Proposed (awaiting Fahad's confirmation)
- **Date:** 2026-12-16
- **Changes in part:** [ADR 0021](0021-mobile-m4-screens-in-the-app.md), only for reports on a recap photo and for `photo_consent` reports on an event. Every other report stays on the web as ADR 0021 says.
- **Builds on:** [ADR 0050](0050-event-recap-photos.md) (event recap photos).

## Context

ADR 0021 kept reports (spec 10.1) out of the Expo app: they were M5, and the app linked to the web. Recap photos (ADR 0050) change that for one case. A photo of someone who didn't agree to it is seen in the app's gallery and viewer, and the person in it needs to act there and then. Sending them to the web means signing in again in the browser (the web keeps its own cookie session, [ADR 0016](0016-web-session-handling.md)), and every minute the photo stays up matters. The recap spec (choice 14) put photo reports in the app; the spec named the ADR 0050, a number the recap ADR took, so this one records it.

## Decision

The app has one report sheet (`apps/mobile/src/components/report-sheet.tsx`), used in two places as of 2026-12-16:

- **"Report photo"** in the photo viewer, on a photo the person can see (`targetType: 'recap'`).
- **"Ask us to check"** under "You may not see every photo" in an event's gallery, which reports the event with `photo_consent` already chosen (`targetType: 'event'`), for a photo of you that you can't see.

Both call the same `POST /v1/reports` as the web. What the sheet does:

- **Reasons offered**, in this order: "Shows someone who didn't agree" (`photo_consent`), then `harassment`, `hate`, `safety`, `spam` and `other`, with optional details (up to 1,000 characters). The API refuses `photo_consent` on anything but a photo or an event.
- **`photo_consent` and `safety` hide the photo at once**, in the same transaction as the report, until a moderator looks (`HOLDING_REASONS` in `apps/api/src/moderation/report-filing.ts`), unless a moderator already kept it. The reporter is not told the photo was hidden: the sheet says only that the report was sent. The photo leaves their gallery on the next refresh. Once the report sheet is closed, the viewer shows no photo in its place, only "Next photo" or "Previous photo" (when other photos are left) and "Close", rather than saying why. The sheet stays open with its "sent" note until the reporter closes it, even when the photo reported was the only one. A `photo_consent` report on an event hides nothing; it goes to moderators.
- **Limits.** Reports share one limit of 20 a day per person (`REPORTS_PER_DAY`, `report_cap_reached`) with every other report, from the web or the app. "I'm in this photo" has its own limit next to it: 10 a day of take-downs that need a moderator (`TAKEDOWN_REVIEWS_PER_DAY`, `takedown_cap_reached`). The report a take-down files is not refused by the 20, but it does count towards it for later reports that day.
- **Nothing identifies the reporter** to the person who posted the photo or to the person reported: no response, notice, push or state line names them, and the uploader's line says only "Hidden while we review it." The report row keeps the reporter's id for moderators, as every report does.
- **No block action.** The sheet reports and nothing else. Blocking a person stays where it already is (their profile), so a report about a photo never reveals who posted it when the gallery shows "Someone who was there".

**App store rules (UNVERIFIED, not checked against the current texts).** Apple's App Review Guidelines (1.2, user-generated content) are understood to ask for a way to report offensive content and to block abusive users, and Google Play's user-generated content policy for an in-app way to report it. In-app photo reports go some way to that; whether a block action is needed on the photo itself, and whether the other reports must also move into the app before release, is to be checked before submission.

## Consequences

- The app now has a report screen, its first. Other reports (people, events for other reasons, communities, messages) still open the web until a later ADR moves them.
- A report with `photo_consent` or `safety` takes a photo down for everyone until a moderator looks. That is the point for consent, and it can be misused: the daily limit, one open report per person and target, and moderators restoring the photo are the checks.
- The reporter sees the photo disappear without being told why. That keeps the uploader's position and the moderation state out of the reporter's view, at the cost of a moment's surprise.
- The sheet's reasons must stay in step with the API's report reasons and the web's report form.

## Alternatives considered

- **Keep all reports on the web (ADR 0021 as it stands).** Rejected for photos: a second sign-in in the browser stands between a person and a photo of them they didn't agree to.
- **Move every report into the app now.** Deferred: it is M5 work, and the other targets need screens the app doesn't have.
- **Tell the reporter the photo was hidden.** Rejected: it would tell them where the moderation stands, and that a report with one of those two reasons takes a photo down at once.
