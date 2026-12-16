import { ConflictException } from '@nestjs/common';
import type { Event } from '../generated/prisma/client.js';
import { PaidEvents } from '../payments/paid-events.js';

// assertEditable reads only its arguments, so no services are needed.
const paid = Object.create(PaidEvents.prototype) as PaidEvents;
const startsAt = new Date('2027-01-16T02:30:00.000Z');
const event = { status: 'open', allInPriceCents: 2300, startsAt } as Event;

describe('editing a published paid event', () => {
  it('lets the unchanged start through, as the edit form sends it with every save', () => {
    expect(() =>
      paid.assertEditable(event, { startsAt: startsAt.toISOString(), durationMinutes: 120 }),
    ).not.toThrow();
  });

  it('still refuses a moved start', () => {
    expect(() =>
      paid.assertEditable(event, {
        startsAt: new Date(startsAt.getTime() + 3600_000).toISOString(),
      }),
    ).toThrow(ConflictException);
  });
});
