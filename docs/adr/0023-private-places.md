# ADR 0023: Private places for events

- **Status:** Accepted (Fahad accepted the proposals on 2026-12-11)
- **Date:** 2026-12-06

## Context

Hosts want to hold small events at home (board game night, a dinner). The v1 design only had public venues, and [vision.md](../product/vision.md#trust-and-safety-launch) asks that events with strangers stay public until people are confirmed. The address of a home is sensitive: publishing it to anyone with a link, to search engines, to link previews or to calendar files sent too early is a safety risk for the host. [ADR 0008](0008-identity-tags-and-sensitive-data.md) already gives us application-layer field encryption (KMS in AWS, a local key on a developer machine), used for private interests.

## Decision

**A separate table, one row per event.** `event_private_places` holds `address_enc` (encrypted street address), `area_name` and `area_lat`, `area_lng`. `events.venue_id` becomes nullable; an event has a venue or a private place, never both (enforced in the API, which also clears the other when a host switches).

**What the host provides.** A street address (typed), and a neighbourhood or nearby landmark picked with the existing place search. The landmark supplies the area name and a point. We store the point **rounded to two decimals** (about 1.1 km north-south, 0.7 km east-west in Calgary). We never store or return the exact coordinates of the home, because we don't geocode the address. Hosts who pick a landmark right next to their home still only reveal about a kilometre.

**Who sees what.**

| Viewer | Area name ("Near Elbow Park") and rounded point | Street address |
|---|---|---|
| Signed out, stranger, pending requester, declined, blocked | yes | no |
| Host and co-hosts | yes | yes |
| Participants with status `going` or `attended` | yes | yes |

The area appears in the page, Explore, near-me search, link previews and the web page title. The address appears only in the event detail response and the calendar download for the viewers in the right-hand column, and in emails and calendar attachments sent to them. Because the address is only readable by a decrypting call that sits after the viewer check, list queries never load it (the summary query selects the area columns only).

**Reveal is fixed, not a host option.** A private place forces `location_reveal = after_approval`, whatever the client sends. Open events reveal on joining (joining is confirming). Approval events reveal when the host approves.

**Encryption context** binds each ciphertext to its event (`purpose` and `eventId`), so a value copied to another row fails to decrypt. If field encryption isn't configured the API answers 503 `feature_unavailable` and does not create the event. We do not fall back to storing plaintext.

**Purging.**
- Cancelling an event deletes the row in the same transaction. Deleting a draft cascades.
- Deleting an account deletes the rows for every event that person hosted, past ones included, in the deletion transaction.
- The row is deleted by the foreign key if the event itself is ever deleted.

**Not in logs, examples or telemetry.** Request bodies aren't logged. The address is not sent to PostHog or Sentry (the same rule as sensitive interests). OpenAPI examples use a placeholder, not an address.

**Not combined with repeats.** A recurring series copies a template with a venue; a private address would need a new row per occurrence and a decision about when each is purged. Not allowed for now (`private_place_no_repeat`).

## Consequences

- The detail page and calendar file can leak if a future endpoint returns the place without the viewer check. The e2e suite asserts the address is absent for each non-participant viewer and for each response that lists events.
- Editing a private place tells people who are going ("time or place changed"), like a venue change.
- A host's neighbourhood is public, which is a deliberate trade for being findable near-me. A host who wants no area at all has no option yet.
- Notification emails to hosts about join requests include the address (the host knows it anyway).

## Alternatives considered

- **Encrypt `custom_location` and `custom_address` on `events`** as the v1 data model sketched. Rejected: a separate table keeps the sensitive columns out of every event query and makes purging one statement.
- **Geocode the address and show a jittered point.** Needs a geocoding provider we don't have yet, and a jitter can be averaged out over repeated requests. A fixed rounded point from a landmark leaks no more than the area.
- **Reveal the address a few hours before the event** instead of on confirming. Many hosts want guests to know sooner, and it needs a scheduled job. Left as an open question.
- **Keep the address after the event** for the host's history. Rejected for now: purging on cancel and account deletion is required, and keeping it forever is not.
