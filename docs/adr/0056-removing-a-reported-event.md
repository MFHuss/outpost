# ADR 0056: What "Remove" does to a reported event and its series

- **Status:** Proposed (2026-12-16, awaiting Fahad's confirmation)
- **Date:** 2026-12-16
- **Refines:** [ADR 0019](0019-reports-moderation-and-account-deletion.md) (the "remove content" action)

## Context

Until now, a moderator's "Remove" on a reported event purged its cover and chat link and, for an event still to come, cancelled it. The title and description stayed on the public event page under a "Cancelled by the host" banner, and an event that had already ended was not changed at all, although the report was marked actioned. Removing one date of a repeating event left the other dates, copies of the same text and cover, in Explore, and the series kept creating new ones.

Elsewhere, removal hides the content and keeps the row: a removed community is suspended and answers 404, a removed announcement is marked deleted and hidden. Moderators need the reported text afterwards, as evidence for a dispute or a restore.

## Decision

- **A removed event is marked, not rewritten.** `events.removed_at` is set whatever the status. The event page answers 404 to everyone, its host included, except staff (moderators and admins), who still see it in full. The event leaves the host's and guests' own event lists. The title and description stay in the row unchanged, as the evidence; `moderation_actions` and `audit_log` record the action as before.
- **An event still to come is also cancelled,** as before: holds released, charges dealt with, the private address deleted, guests told.
- **A series goes as a whole.** Every date of a series is a copy of one template, so removing any date removes every date: all are marked removed, the ones still to come are cancelled, and the series is ended (`active_until` set to now, and paused). A host can no longer resume an ended series (409 `series_ended`). The cover is cleared from the template, so no later copy points at the purged photo.
- **Restore shows it again.** A moderator's restore clears the mark on the event and on the dates removed with it. Cancelled dates stay cancelled and the series stays ended: people were told it is off. Restore does not bring back the cover photo or the chat link: both were deleted at removal (the photo from the bucket and the CDN), so the host adds them again if they want.
- **Its text is not shown anywhere but to staff.** Besides the event page and the person's lists, a removed event is left out of "met at" on profiles and in "your people", out of the host's manage screen and series screen, and inbox rows about it lose its title and link: they say only that Outpost removed an event (`eventRemoved` in the payload, added 2026-12-16).
- **Its people are told once, in plain words** (added 2026-12-16). The removal sends one notice, not one per date, and only about the dates it took down: pressing Remove again on another date of a series already removed tells nobody again and leaves the earlier mark as it was. Who hears and what about is fixed when the removal happens, before any hold is released or waitlist cleared, so a restore before the notice goes out changes nothing: the dates stay cancelled and the people still hear it.
  - The host and co-hosts hear that Outpost removed their event on the reported date, and why.
  - A guest who held, waited for or asked for a place on dates still to come hears every one of those dates, with a calendar cancel for each date they had a calendar entry for (people who were going). The cancel names neither the event nor the place.
  - A guest whose dates were all over hears that the event they joined on that date was removed and that it had already taken place.
  - No notice carries the title or a link to the event.
- **Removing a series closes its other reports.** Open reports on any date of a series a removal takes down are resolved with it, as reports on the same target already were.
- **Who may rule on a report** (B083, added 2026-12-16). Nobody acts on a report about themselves or their own content (the event's host, the community's creator, the announcement's author), whatever the action. Someone who runs the content without being its author, a co-host of the event or an owner or host of its community, may Remove, Warn and Suspend, so abuse in their community can still be taken down when they are the only staff; they may not Dismiss or Restore, which would let them shield it.
- The admin queue shows a removed event's status as `removed`, and marks a repeating event as such.

## Open question

- **Should removing a finished paid event stop the host's payout?** Today it does not: an event that already happened is hidden, and its charges and payout stay as they were. This is the owner's decision; nothing is built for it ([open questions](../open-questions.md)).

## Consequences

- One nullable column, safe for a rolling deploy. Public lists already show only open and confirmed events, so the event page and the person's own lists are the only reads that need the mark.
- A host whose event was removed sees it disappear from their lists; the removal notice and the warning flow tell them why.
- Payment notices about a removed event link to the person's plans, not to the event page, and their inbox rows carry no title, whether sent before or after the removal. Their push and email text still names the event by its title (as of 2026-12-16), as it did before; making that text plain is left to the next payments change.
- A moderator who wants to take down one date of a series but not the rest cannot. That is rare, since the dates share their text and cover; the host can recreate a single event.

## Alternatives considered

- **Overwrite the title and description with a placeholder.** No read paths change, but it destroys the evidence, and the slug keeps the original words.
- **Remove only the reported date.** Leaves identical content up and needs one report per date; the series keeps making more.
- **Show a neutral "removed" page instead of 404.** Kinder to guests who held a spot, but they are already told by the cancellation notice, and a 404 matches how a removed community behaves.
