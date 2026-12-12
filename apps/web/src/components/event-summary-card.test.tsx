import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { EventSummaryCard } from './event-summary-card';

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
