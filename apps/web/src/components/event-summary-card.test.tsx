import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  EventBoard,
  EventList,
  EventSummaryCard,
  badgeFor,
  paymentNote,
} from './event-summary-card';

type Summary = Schemas['EventSummaryDto'];

const base = {
  id: 'e1',
  slug: 'pickup-soccer',
  title: 'Thursday pickup soccer',
  startsAtLocal: '2026-12-17T18:30:00-07:00',
  timezone: 'America/Edmonton',
  status: 'published',
  placeName: 'Shouldice Athletic Park',
  cityName: 'Calgary',
  placePrivate: false,
  host: { displayName: 'Dev Patel', username: 'dev' },
  spots: { taken: 3, min: 10, max: 14, open: 11 },
  tags: [],
  friendsGoing: [],
  community: null,
  coverUrl: null,
  viewer: { role: 'none', participationStatus: 'none' },
  price: null,
} as unknown as Summary;

describe('badgeFor', () => {
  const live = new Date('2026-12-16T12:00:00Z');
  const card = (
    status: string,
    participationStatus: string | null,
    extra: { endsAt?: string; wasThere?: boolean } = {},
  ) =>
    ({
      ...base,
      status,
      endsAt: extra.endsAt ?? '2026-12-18T04:30:00Z',
      viewer: { role: 'participant', participationStatus, wasThere: extra.wasThere ?? false },
    }) as unknown as Summary;

  it('says so when the event is not happening, even though the person is still going', () => {
    expect(badgeFor(card('not_happening', 'going'), live)?.label).toBe('Not happening');
  });

  it('labels a waitlisted event, and only a live going spot is "in"', () => {
    const full = { ...card('open', 'waitlisted'), spots: { ...base.spots, open: 0 } } as Summary;
    expect(badgeFor(full, live)?.label).toBe("You're on the waitlist");
    expect(badgeFor(card('confirmed', 'going'), live)?.label).toBe("You're in");
    expect(badgeFor(card('open', 'requested'), live)?.label).toBe('Waiting for the host');
  });

  it('says a spot opened to someone waiting who can take one now', () => {
    const waiting = card('open', 'waitlisted');
    const full = { ...waiting, spots: { taken: 14, min: 10, max: 14, open: 0 } } as Summary;
    // `open` counts the spot held for this viewer's own offer.
    const offered = { ...waiting, spots: { taken: 13, min: 10, max: 14, open: 1 } } as Summary;
    expect(badgeFor(full, live)?.label).toBe("You're on the waitlist");
    expect(badgeFor(offered, live)?.label).toBe('A spot opened');
  });

  it('after it ends, says went or ended and never a live status', () => {
    const over = { endsAt: '2026-12-15T04:30:00Z' };
    expect(badgeFor(card('completed', 'attended', { ...over, wasThere: true }), live)?.label).toBe(
      'You went',
    );
    expect(badgeFor(card('completed', 'going', over), live)?.label).toBe('Ended');
    expect(badgeFor(card('confirmed', 'waitlisted', over), live)?.label).toBe('Ended');
    expect(badgeFor(card('open', 'requested', over), live)?.label).toBe('Ended');
  });

  it('has no label for a request that was declined', () => {
    expect(badgeFor(card('open', 'declined'), live)).toBeUndefined();
  });
});

describe('EventSummaryCard payment note', () => {
  const paid = (paymentState: string | null, status = 'confirmed') =>
    ({
      ...base,
      status,
      endsAt: '2099-01-01T04:30:00Z',
      price: { allInCents: 1650, currency: 'CAD' },
      viewer: { role: 'participant', participationStatus: 'going', paymentState },
    }) as unknown as Summary;

  it('shows the viewer their own payment state on a paid card', () => {
    expect(paymentNote(paid('refund_pending'))).toBe(t('plans.pay_refund_pending'));
    const html = renderToStaticMarkup(<EventSummaryCard event={paid('held')} />);
    expect(html).toContain(t('plans.pay_held'));
  });

  it('says nothing for no state, and "not charged yet" never once it is called off', () => {
    expect(paymentNote(paid(null))).toBeNull();
    expect(paymentNote(paid('committed', 'cancelled_by_host'))).toBe(t('plans.pay_notCharged'));
  });
});

describe('EventSummaryCard price', () => {
  it('shows the all-in price from the API for a paid event, not Free', () => {
    const html = renderToStaticMarkup(
      <EventSummaryCard
        event={{
          ...base,
          price: {
            allInCents: 1250,
            priceCents: 1000,
            serviceFeeCents: 250,
            refundPolicy: 'half',
            currency: 'CAD',
            goNoGoAt: null,
          },
        }}
      />,
    );
    expect(html).toContain('$12.50');
    expect(html).not.toContain('Free');
  });

  it('says Free only when the event has no price', () => {
    const html = renderToStaticMarkup(<EventSummaryCard event={base} />);
    expect(html).toContain('Free');
  });
});

describe('EventSummaryCard lines', () => {
  const now = new Date('2026-12-15T12:00:00-06:00');
  const event = (o: Record<string, unknown> = {}) =>
    ({
      ...base,
      status: 'open',
      startsAt: '2026-12-18T00:30:00Z',
      endsAt: '2026-12-18T02:30:00Z',
      startsAtLocal: '2026-12-17T18:30:00-06:00',
      viewer: { role: 'none', participationStatus: null },
      ...o,
    }) as unknown as Summary;
  const paid = (goNoGoAt: string | null, o: Record<string, unknown> = {}) =>
    event({ price: { allInCents: 3300, currency: 'CAD', goNoGoAt }, ...o });
  /** The card's words, without markup. */
  const text = (e: Summary, props: { showDate?: boolean; showNote?: boolean } = {}) =>
    renderToStaticMarkup(<EventSummaryCard event={e} now={now} {...props} />)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, "'")
      .replace(/\s+/g, ' ');

  it('says what a paid plan still needs and by when, and nothing after the deadline', () => {
    const soon = '2026-12-17T01:00:00Z';
    expect(text(paid(soon))).toContain('Happens if 7 more are in by Wed, 7:00 p.m. ');
    expect(text(paid(soon, { spots: { taken: 9, min: 10, max: 14, open: 5 } }))).toContain(
      'Happens if 1 more is in by',
    );
    expect(text(paid(soon, { spots: { taken: 10, min: 10, max: 14, open: 4 } }))).toContain(
      "Enough people are in. It's decided Wed, 7:00 p.m. ",
    );
    expect(text(paid('2026-12-31T01:00:00Z'))).toContain('by Wed, Dec 30, 7:00 p.m.');
    expect(text(paid('2026-12-15T01:00:00Z'))).not.toContain('Happens');
  });

  it('says a paid plan is happening only once it is confirmed', () => {
    const enough = { spots: { taken: 12, min: 10, max: 14, open: 2 } };
    const at = '2026-12-17T01:00:00Z';
    expect(text(paid(at, enough))).not.toContain(t('event.happening'));
    const confirmed = text(paid(at, { ...enough, status: 'confirmed' }));
    expect(confirmed).toContain(t('event.happening'));
    expect(confirmed).not.toContain(t('event.chargeNotice'));
  });

  it('offers the waitlist only for a full paid plan the viewer has no place in', () => {
    const full = { spots: { taken: 14, min: 10, max: 14, open: 0 } };
    const at = '2026-12-17T01:00:00Z';
    expect(text(paid(at, full))).toContain(t('event.full'));
    expect(text(event(full))).toContain('Full.');
    expect(text(event(full))).not.toContain(t('event.full'));
    const going = { viewer: { role: 'participant', participationStatus: 'going' } };
    expect(text(paid(at, { ...full, ...going }))).not.toContain(t('event.full'));
  });

  it('says nothing about joining or deciding once it is off or over', () => {
    for (const status of ['cancelled_by_host', 'not_happening', 'completed']) {
      const words = text(paid('2026-12-17T01:00:00Z', { status, placeName: null }));
      expect(words).not.toMatch(/Happens if|is hosting|once you're in|won't be charged/);
      expect(words).toContain('Hosted by Dev Patel');
    }
  });

  it('writes a shown, a private and a hidden place, and the date outside a day', () => {
    expect(text(event())).toContain('Thu, Dec 17, 6:30 p.m. at Shouldice Athletic Park');
    expect(text(event(), { showDate: false })).not.toContain('Dec 17');
    expect(text(event({ placeName: 'Near Bridgeland', placePrivate: true }))).toContain(
      '6:30 p.m. Near Bridgeland',
    );
    expect(text(event({ placeName: null }))).toContain("The place is shared once you're in.");
  });

  it('names the community in place of the host, and never tells a host who is hosting', () => {
    const club = text(event({ community: { slug: 'run', name: 'Bow River Run Club' } }));
    expect(club).toContain('Bow River Run Club');
    expect(club).not.toContain('Dev Patel is hosting');
    const mine = text(paid(null, { viewer: { role: 'host', participationStatus: null } }));
    expect(mine).toContain(t('event.youreHosting'));
    expect(mine).not.toMatch(/Dev Patel|won't be charged/);
  });

  it('shows the host’s note only when asked to, and copes without the field', () => {
    const noted = event({ hostNote: 'No teams, no score.' });
    expect(text(noted)).not.toContain('No teams');
    expect(text(noted, { showNote: true })).toContain('No teams, no score. Dev Patel');
    expect(text(event(), { showNote: true })).toContain('Thursday pickup soccer');
  });

  it('leaves the date to the heading in a list by day, and keeps it elsewhere', () => {
    const words = (html: string) => html.split('Dec 17').length - 1;
    expect(words(renderToStaticMarkup(<EventBoard events={[event()]} />))).toBe(0);
    expect(words(renderToStaticMarkup(<EventList events={[event()]} />))).toBe(1);
  });
});
