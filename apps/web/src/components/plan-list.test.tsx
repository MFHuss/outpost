import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { PlanDays, PlanRows, groupByDay } from './plan-list';

type Summary = Schemas['EventSummaryDto'];

const plan = (
  title: string,
  startsAtLocal: string,
  tags: Partial<Summary['tags'][number]>[] = [],
) =>
  ({
    id: title,
    slug: title.toLowerCase().replaceAll(' ', '-'),
    title,
    startsAtLocal,
    endsAt: '2099-01-01T00:00:00Z',
    timezone: 'America/Edmonton',
    status: 'open',
    placeName: 'Riley Park',
    placePrivate: false,
    host: { displayName: 'Dev Patel', username: 'dev' },
    spots: { taken: 3, min: 1, max: 12, open: 9 },
    tags,
    friendsGoing: [],
    community: null,
    coverUrl: null,
    viewer: { role: 'none', participationStatus: null },
    price: null,
  }) as unknown as Summary;

const late = plan('Late show', '2026-12-24T23:30:00-06:00');
const early = plan('Night walk', '2026-12-25T00:30:00-06:00');
const lunch = plan('Lunch run', '2026-12-25T12:00:00-06:00');

describe('groupByDay', () => {
  it('puts each plan on the day it starts, in the order given', () => {
    expect(groupByDay([late, early, lunch]).map((d) => [d.day, d.events.length])).toEqual([
      ['Thursday, December 24', 1],
      ['Friday, December 25', 2],
    ]);
    expect(groupByDay([])).toEqual([]);
  });
});

describe('PlanDays', () => {
  it('gives the day once, as a heading of the level asked for', () => {
    const html = renderToStaticMarkup(<PlanDays events={[early, lunch]} dayHeading="h2" />);
    expect(html.match(/Friday, December 25/g)).toHaveLength(1);
    expect(html).toMatch(/<h2[^>]*>Friday, December 25<\/h2>/);
  });
});

describe('PlanRows', () => {
  const tagged = plan('Pickleball', '2026-12-25T18:00:00-06:00', [
    { id: '1', label: 'Racquet sports', category: 'activity' },
    { id: '2', label: 'Beginner friendly', category: 'vibe' as never },
  ]);

  it('says who a plan is for where someone is choosing, and nowhere else', () => {
    const choosing = renderToStaticMarkup(<PlanRows events={[tagged]} showTags />);
    expect(choosing).toContain('Beginner friendly');
    expect(choosing).not.toContain('Racquet sports');
    expect(renderToStaticMarkup(<PlanRows events={[tagged]} />)).not.toContain('Beginner friendly');
  });
});
