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
- **Its people are told once, in plain words.** The removal sends one notice, not one per date: the host and co-hosts hear that Outpost removed their event on a given date and why; everyone who was going, waiting or attended hears that Outpost removed the event they joined on that date. Neither carries the title or a link to the event (added 2026-12-16).
- **A moderator who runs the content does not rule on it.** Besides the owner, a co-host of the event and an owner or host of its community cannot act on reports about it, restoring included (B083, added 2026-12-16).
- The admin queue shows a removed event's status as `removed`, and marks a repeating event as such.

## Open question

- **Should removing a finished paid event stop the host's payout?** Today it does not: an event that already happened is hidden, and its charges and payout stay as they were. This is the owner's decision; nothing is built for it ([open questions](../open-questions.md)).

## Consequences

- One nullable column, safe for a rolling deploy. Public lists already show only open and confirmed events, so the event page and the person's own lists are the only reads that need the mark.
- A host whose event was removed sees it disappear from their lists; the removal notice and the warning flow tell them why.
- Payment notices sent while the holds are released still name the event by its title, as they did before; their inbox rows lose the title once the event is removed.
- A moderator who wants to take down one date of a series but not the rest cannot. That is rare, since the dates share their text and cover; the host can recreate a single event.

## Alternatives considered

- **Overwrite the title and description with a placeholder.** No read paths change, but it destroys the evidence, and the slug keeps the original words.
- **Remove only the reported date.** Leaves identical content up and needs one report per date; the series keeps making more.
- **Show a neutral "removed" page instead of 404.** Kinder to guests who held a spot, but they are already told by the cancellation notice, and a 404 matches how a removed community behaves.
