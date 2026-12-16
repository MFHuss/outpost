# Vendor integrations

*Last updated 2026-09-29. Status: **design, not built**. Vendor API availability is **UNVERIFIED**; each needs a spike before it's committed to.*

The goal: make systems Outpost doesn't control behave reliably inside its own flows.

## Connector interface

The same shape as Taggr's provider registries: one interface, a registry, and no `if vendor === ...` anywhere in business logic.

```ts
interface VendorConnector {
  readonly key: string;                       // "manual", "square", "bookeo", ...
  capabilities: {
    availability: boolean;
    holds: boolean;
    webhooks: boolean;
    cancel: boolean;
  };

  listAvailability(q: AvailabilityQuery): Promise<Slot[]>;
  placeHold(req: HoldRequest): Promise<HoldRef>;          // reserve a slot pending go/no-go
  confirmBooking(ref: HoldRef, party: Party): Promise<BookingRef>;
  cancel(ref: BookingRef | HoldRef, reason: string): Promise<void>;
  handleWebhook(raw: RawWebhook): Promise<NormalizedVendorEvent[]>;
  reconcile(window: DateRange): Promise<ReconcileReport>; // what they have vs what we have
}
```

- Connectors **without** a capability degrade gracefully. For example, with no holds, the booking is made at go/no-go.
- Credentials live per venue in **Secrets Manager**; OAuth tokens are refreshed by a scheduled job.
- All connector calls run in **workers**, with retries and a dead-letter queue, never on the request path.

## Integration ladder

| Order | Connector | How it works | Why |
|---|---|---|---|
| 1 | **Manual** (MVP) | At go/no-go the venue gets an email or SMS: "Group of 8, Sat 7 pm, $200 prepaid. Confirm or decline?". The link is signed and expires. | Works with every venue on day one |
| 2 | **Square** (Appointments / Bookings API) | Many Calgary small businesses use Square | Broad reach |
| 3 | **Bookeo / FareHarbor / Checkfront / Resova / Peek** | Activity and tour booking platforms (escape rooms, axe throwing, tours) | The activity-venue segment |
| 4 | **Rinks and leisure centres** | Often municipal or legacy systems, frequently no API | Likely manual plus a CSV import; a real-world integration problem worth writing up |
| 5 | **Outpost Partner API** | Outpost's own REST API + webhooks + OpenAPI docs for venues and platforms to integrate with | Turns Outpost into a platform |

### Manual connector as built (2026-12-16, [ADR 0049](../adr/0049-venue-booking-requests.md))

The first version asks when the host asks, not at go/no-go, and is off in every deployed environment (`VENUE_REQUESTS = "off"`, checked by a Terraform test).

- **Links.** Random tokens, stored as a sha256, revoked when the request changes. Each link row also stores the hash of the address its email went to.
- **"Something wrong?"** Each choice acts and emails staff once per link.
  - *Stop emails* opts out the address the email reached and declines every request still waiting there, under any vendor with that address.
  - *Not us* pauses that vendor and tells staff; that vendor's open requests close and each host is told. Nothing is opted out.
  - *Bad request* mutes the host for that venue.
  - A choice from an email sent to an earlier contact never changes anything at the current one.
- **Contact changes.** Staff check the new contact. A waiting request is asked again at the new address only when the first ask's checks still pass there (not opted out, host not muted, not a host or co-host address); otherwise it closes and the host is told.
- **After the event.** The link page keeps only the state; a title that looks like a link shows as "an event". A date that has started keeps its booking when its event is removed; only the title and note are cleared.
- **Renames** wait 15 minutes in one job per booking, then the venue gets the latest name only if it is not the one it was last sent. At most three rename emails a day per booking, and per vendor and series. Dates of one series at the same venue share one email, with a cancel link for each date. Other host edits are bounded already: a new time or bigger group asks again after a 10-minute wait, at most four revisions; a smaller group sends nothing; asking again after a cancel counts against the ask limits.
- **Host notices** go through the notifier: once per message, and email and push follow the host's event-changes setting.

## Outpost for Venues (dashboard)

A small web area in `apps/web` for venues:
- confirm or decline requests;
- post **group slots** (including discounted off-peak ones);
- see upcoming bookings and payouts;
- connect a booking platform;
- set their Stripe Connect account.

## Reconciliation

A nightly job per connected venue compares Outpost's bookings with the venue system's bookings and flags:
- bookings missing on either side;
- mismatched party sizes or times;
- cancellations made on one side only.

The results show on an ops dashboard and send an alert. Write up each integration as a short case study: the constraints, the failure modes and how they were handled.
