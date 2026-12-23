import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { planCard } from './plan-card';

type Summary = Schemas['EventSummaryDto'];

const now = new Date('2027-05-12T15:00:00Z');
const person = (displayName: string) => ({ displayName, username: displayName, avatarUrl: null });

/** Dev's free frisbee on Friday: 4 in, hoping for 6, room for 12. */
const plan = (over: Partial<Summary> = {}) =>
  ({
    id: 'e1',
    slug: 'after-work-frisbee',
    title: 'After-work frisbee',
    startsAt: '2027-05-15T00:00:00Z',
    endsAt: '2027-05-15T02:00:00Z',
    startsAtLocal: '2027-05-14T18:00:00-06:00',
    endsAtLocal: '2027-05-14T20:00:00-06:00',
    timezone: 'America/Edmonton',
    status: 'open',
    placeName: 'Riley Park',
    placePrivate: false,
    cityName: 'Calgary',
    host: person('Dev'),
    community: null,
    spots: { taken: 4, min: 6, max: 12, open: 8 },
    price: null,
    tags: [],
    friendsGoing: [],
    viewer: { role: 'none', participationStatus: null },
    ...over,
  }) as unknown as Summary;

const price = (over = {}) =>
  ({
    allInCents: 3300,
    currency: 'CAD',
    goNoGoAt: '2027-05-14T01:00:00Z',
    ...over,
  }) as Summary['price'];

describe('planCard', () => {
  it('says when, where, how full and what the host hopes for', () => {
    const c = planCard(plan(), {}, now);
    expect(c.whenLine).toBe('6:00 p.m. at Riley Park');
    expect(c.from?.line).toBe('Dev is hosting');
    expect(c.meta).toBe('Free. 4 of 12 in. Dev is hoping for 6.');
    expect(c.fate).toBeNull();
    expect(c.dayLine).toBe('Friday at Riley Park');
    expect(planCard(plan(), { showDate: true }, now).whenLine).toMatch(
      /^Fri\.?, May 14, 6:00 p\.m\. at Riley Park$/,
    );
  });

  it('says what a paid plan still needs, and by when', () => {
    const c = planCard(plan({ price: price() }), {}, now);
    expect(c.meta).toBe('$33 all in. 4 of 12 in.');
    expect(c.fate?.line).toMatch(/^Happens if 2 more are in by Thu\.?, 7:00 p\.m\.$/);
    expect(c.chargeNotice).toBe("You won't be charged unless it happens.");
    const enough = plan({ price: price(), spots: { taken: 6, min: 6, max: 12, open: 6 } });
    expect(planCard(enough, {}, now).fate?.line).toMatch(/^Enough people are in\./);
    const on = planCard(plan({ price: price({ allInCents: 1250 }), status: 'confirmed' }), {}, now);
    expect(on.fate?.line).toBe("It's happening");
    expect(on.meta).toMatch(/^\$12\.50 all in\./);
    expect(on.chargeNotice).toBeNull();
  });

  it('leaves the money and the decision to the page around it when brief', () => {
    const c = planCard(plan({ price: price() }), { brief: true }, now);
    expect([c.fate, c.paymentNote, c.chargeNotice]).toEqual([null, null, null]);
    expect(c.label).not.toMatch(/charged|happens if/i);
  });

  it('does not promise there is no charge while a payment is being checked', () => {
    const viewer = {
      role: 'participant',
      participationStatus: 'going',
      paymentState: 'committed',
      paymentChecking: true,
    } as Summary['viewer'];
    const c = planCard(plan({ price: price(), viewer }), {}, now);
    expect(c.paymentNote).toBe('Payment still being checked');
    expect(c.chargeNotice).toBeNull();
  });

  it('says nothing about joining or deciding once it is over or called off', () => {
    for (const over of [
      { status: 'cancelled_by_host' as const },
      { status: 'completed' as const },
    ]) {
      const c = planCard(plan({ price: price(), ...over }), {}, now);
      expect(c.fate).toBeNull();
      expect(c.chargeNotice).toBeNull();
      expect(c.from?.line).toBe('Hosted by Dev');
      expect(c.ahead).toBe(false);
    }
  });

  it('keeps a hidden or private place as the API gave it', () => {
    expect(planCard(plan({ placeName: null }), {}, now).whenLine).toBe(
      "6:00 p.m. The place is shared once you're in.",
    );
    const near = plan({ placeName: 'Near Bridgeland', placePrivate: true });
    expect(planCard(near, {}, now).whenLine).toBe('6:00 p.m. Near Bridgeland');
  });

  it('gives a screen reader every line, and does not tell hosts who is hosting', () => {
    const c = planCard(
      plan({
        viewer: { role: 'participant', participationStatus: 'going' } as Summary['viewer'],
        friendsGoing: [person('Maya'), person('Sam')] as Summary['friendsGoing'],
      }),
      { reason: 'Popular in Calgary this week' },
      now,
    );
    expect(c.label).toBe(
      "After-work frisbee. You're in. 6:00 p.m. at Riley Park. Dev is hosting. Free. 4 of 12 in. " +
        'Dev is hoping for 6. Maya and 1 other friend are going. Popular in Calgary this week.',
    );
    const mine = plan({ viewer: { role: 'host' } as Summary['viewer'] });
    expect(planCard(mine, {}, now).from).toBeNull();
    expect(planCard(mine, {}, now).meta).toBe('Free. 4 of 12 in.');
  });
});
