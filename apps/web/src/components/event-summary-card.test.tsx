import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { EventSummaryCard, badgeFor, paymentNote } from './event-summary-card';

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
  spots: { taken: 3, min: 10, max: 14 },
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
    expect(badgeFor(card('open', 'waitlisted'), live)?.label).toBe("You're on the waitlist");
    expect(badgeFor(card('confirmed', 'going'), live)?.label).toBe("You're in");
    expect(badgeFor(card('open', 'requested'), live)?.label).toBe('Waiting for the host');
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
