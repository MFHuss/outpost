import { buildIcs } from '../common/ics.js';
import type { PrivatePlaces } from '../events/private-place.js';
import type { Email } from './email.js';

/**
 * The place for an email or calendar file. Call it only for a recipient who may
 * have it (canSeeLocation, canSeeAddress): a private address is read (decrypted)
 * here.
 */
export async function placeLine(
  privatePlaces: PrivatePlaces,
  event: { id: string; venue: { name: string; address: string } | null },
): Promise<string | undefined> {
  if (event.venue) return `${event.venue.name}, ${event.venue.address}`;
  return (await privatePlaces.address(event.id)) ?? undefined;
}

/** The calendar file that adds an event to the reader's calendar, or takes it out. */
export function calendarFile(
  event: { id: string; title: string; startsAt: Date; endsAt: Date; updatedAt: Date },
  opts: { url: string; place: string | undefined; cancelled?: boolean },
): NonNullable<Email['attachments']>[number] {
  return {
    filename: 'event.ics',
    contentType: 'text/calendar; method=' + (opts.cancelled ? 'CANCEL' : 'PUBLISH'),
    content: buildIcs({
      uid: `${event.id}@outpost`,
      title: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      location: opts.place,
      url: opts.url,
      sequence: Math.floor(event.updatedAt.getTime() / 1000),
      cancelled: opts.cancelled,
    }),
  };
}

/**
 * Whether the event is still to come: not removed, not cancelled or called off,
 * not over. Only then does a notice confirm a place or add it to a calendar (E004).
 */
export function isUpcoming(event: {
  removedAt: Date | null;
  status: string;
  endsAt: Date;
}): boolean {
  return (
    !event.removedAt &&
    (event.status === 'open' || event.status === 'confirmed') &&
    event.endsAt.getTime() > Date.now()
  );
}
