/**
 * An event that has happened. `paid_out` is a completed paid event whose host
 * payout has gone out, so it reads the same as `completed` to everyone.
 */
export function isOverStatus(status: string): boolean {
  return status === 'completed' || status === 'paid_out';
}

/** The host called it off, or go/no-go said no: nothing about it is still on offer. */
export function isCalledOff(status: string): boolean {
  return status === 'cancelled_by_host' || status === 'not_happening';
}

/**
 * Whether a person can still take a spot (or join the waitlist): the event is open or
 * confirmed and has not started. Cards, the event page and Plans all ask this one question.
 */
export function isJoinableNow(
  event: { status: string; startsAt: string | Date },
  now = new Date(),
): boolean {
  return (
    (event.status === 'open' || event.status === 'confirmed') && new Date(event.startsAt) > now
  );
}

/**
 * Still on for the host: open or confirmed and not yet over. An event keeps its status for a
 * while after it ends (until the job that completes it runs), so the status alone would still
 * offer edit, share and cancel on an event that has already happened.
 */
export function isLiveNow(
  event: { status: string; endsAt: string | Date },
  now = new Date(),
): boolean {
  return (event.status === 'open' || event.status === 'confirmed') && new Date(event.endsAt) > now;
}

/**
 * "You won't be charged unless it happens" is only true while the event is open: once it is
 * confirmed cards are charged, and once it is over or called off the line says nothing true.
 */
export function showsNoChargeNotice(
  event: { status: string; startsAt: string | Date },
  now = new Date(),
): boolean {
  return event.status === 'open' && isJoinableNow(event, now);
}

/** Which banner key the event page shows at the top, or null when there is nothing to say. */
export function eventBannerKey(
  status: string,
  started: boolean,
):
  | 'event.cancelled'
  | 'event.completed'
  | 'event.notHappening'
  | 'event.draft'
  | 'event.started'
  | null {
  if (status === 'cancelled_by_host') return 'event.cancelled';
  if (isOverStatus(status)) return 'event.completed';
  if (status === 'not_happening') return 'event.notHappening';
  if (status === 'draft') return 'event.draft';
  return (status === 'open' || status === 'confirmed') && started ? 'event.started' : null;
}
