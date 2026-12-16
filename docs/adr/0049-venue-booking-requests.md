# ADR 0049: Venue booking requests by email, with a manual connector

- **Status:** Proposed (2026-12-16, awaiting Fahad's confirmation)
- **Date:** 2026-12-16
- **Builds on:** [ADR 0034](0034-payment-provider-interface.md) (one interface plus a registry for outside systems)

## Context

A host who picks a public venue has no way, inside Outpost, to tell the venue a group is coming or to learn whether it has room. Booking platforms that venues in Calgary use (Square, Bookeo and others) have APIs, but Outpost has no accounts with them and their terms and endpoints are UNVERIFIED. Most small venues answer email, and an email they can act on in one click is the lowest step that works for all of them.

Emailing an address nobody at Outpost has checked would let anyone make Outpost write to a stranger. Venues that never signed up also raise anti-spam questions that counsel has not reviewed (OQ-20, UNVERIFIED).

Paid events reach a go/no-go point before they start. A venue's answer can come before or after it, and a venue that never answers must not stop an event that has enough people.

## Decision

- **Staff-checked contacts only.** Staff add a venue's contact address after checking it by a route they found themselves (a phone call-back, a visit, or an address the venue publishes). The method and a note are stored and audit-logged; the address itself never goes into the audit log. Hosts never type a venue address.
- **A manual connector behind the connector interface.** `apps/api/src/vendors/connectors/` holds one interface and a registry, like the payments provider. The only connector is `manual`: placing a hold sends the request email, confirming sends the "it's happening" email, cancelling sends the cancel or "lapsed" email. Connectors run only in the worker. A later connector for a booking platform plugs in without changing the booking rules.
- **Ask early, settle at go/no-go.** The host asks when they choose, before go/no-go. A yes to a paid event that is still open is `held`; go/no-go "go" makes it `confirmed`, "no-go" cancels it. A yes to a free or already confirmed event is `confirmed` at once. Go/no-go is never blocked by the venue, and the copy tells the host so.
- **Random, revocable links.** The venue answers through a link holding 32 random bytes. Only the token's SHA-256 is stored, so the link is checked against the database and can be revoked (not a JWT). Opening a link changes nothing, because mail scanners open links; only a form submit answers. Every answer, re-ask or ending revokes the booking's other live links. Each link is rate-limited on its own token, since every venue page reaches the API from the web server's address.
- **One transition function.** Every change to a booking goes through `VendorBookings.apply`, under one lock order: event rows by id, then the host's user row, then vendor rows by id, then booking rows by id.
- **The booking follows the event.** A changed time or a bigger group asks again as a new revision after a 10-minute wait, so several quick edits make one email. A new place cancels the booking. Host cancellation, staff removal (every date of a removed series), host suspension and account deletion each end it, and the venue's cancel email never carries the title or a reason.
- **The venue can say "not us", "stop emails" or report a bad request.** Each choice acts, and emails staff, once per link.
  - "Stop emails" puts the address on an opt-out list (stored as a hash) and declines every request still waiting at that address, under any vendor that uses it.
  - "Not us" pauses that vendor and tells staff. The flagged booking and that vendor's other open requests close, and each host is told. Nothing is opted out: the address may be right for another vendor, and staff check it.
  - A bad request mutes that host for that venue.
- **Each link row stores the hash of the address its email went to.** A choice made from an email sent to an earlier contact acts on that earlier address only: "stop emails" opts it out exactly, and nothing changes at the current, checked contact.
- **Off by default outside local.** The `VENUE_REQUESTS` setting is `off` in every deployed environment until counsel has reviewed emailing venues that never signed up, and until no worker older than this change is running (an old worker drops message types and job kinds it does not know). Existing bookings keep working with it off, so nothing is left hanging.

## Consequences

- Hosts can ask a venue in one step, and venues answer without an account.
- Staff work grows with each venue: someone must check each contact by hand.
- A venue that ignores the email costs the host nothing but time: the request expires and the host is told to call.
- Outpost holds venue contact addresses, venue notes and link records. Their retention periods are suggestions under OQ-5 in [open-questions.md](../open-questions.md); no deletion job is built yet.
- The email has no address that reads replies; the copy says so.

## Alternatives

- **Hosts type the venue address.** Rejected: anyone could make Outpost email a stranger.
- **Ask automatically when a paid event is published.** Rejected for now: it would let Outpost promise "nobody is charged unless the venue says yes", but it emails venues for events that may never fill, and it takes the choice from the host.
- **Email the venue only at go/no-go.** Rejected: the venue then has hours, not days, and the host learns of a "no" too late to move.
- **Signed JWT links.** Rejected: they cannot be revoked one by one, and a changed request must make old links useless.
- **A booking-platform connector first.** Deferred: no accounts, and the APIs are UNVERIFIED.
