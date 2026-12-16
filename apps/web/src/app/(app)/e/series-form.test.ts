import { describe, expect, it } from 'vitest';
import { keptTimeDates, parseSeriesForm, readSeriesForm, type SeriesInitial } from './series-form';

describe('keptTimeDates (C013)', () => {
  const date = (id: string, startsAtLocal: string) =>
    ({ id, startsAtLocal, timezone: 'America/Edmonton' }) as never;
  const upcoming = [
    date('d1', '2026-12-17T18:30:00-07:00'),
    date('d2', '2026-12-24T18:30:00-07:00'),
  ];

  it('names the dates that kept their time, in the event time zone', () => {
    const kept = keptTimeDates({ upcoming, startTimeKept: ['d1'] });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/Thursday, December 17/);
    expect(kept[0]).toMatch(/6:30/);
  });

  it('is empty when every date moved', () => {
    expect(keptTimeDates({ upcoming, startTimeKept: [] })).toEqual([]);
    expect(keptTimeDates({ upcoming })).toEqual([]);
  });
});

const VENUE_A = '11111111-1111-4111-8111-111111111111';
const VENUE_B = '22222222-2222-4222-8222-222222222222';
const TAG_A = '33333333-3333-4333-8333-333333333333';
const TAG_B = '44444444-4444-4444-8444-444444444444';

const initial: SeriesInitial = {
  title: 'Thursday pickup soccer',
  description: 'Bring water.',
  venueId: VENUE_A,
  startTime: '18:30',
  durationMinutes: 120,
  minSpots: 4,
  maxSpots: 12,
  tagIds: [TAG_A],
};

/** A form as the browser would send it with nothing edited. */
function form(over: Record<string, string | string[]> = {}) {
  const values: Record<string, string | string[]> = {
    title: initial.title,
    description: initial.description,
    venueId: VENUE_A,
    startTime: '18:30',
    durationMinutes: '120',
    minSpots: '4',
    maxSpots: '12',
    tagIds: [TAG_A],
    ...over,
  };
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) {
    for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
  }
  return fd;
}

describe('series edit form', () => {
  it('sends nothing when nothing changed', () => {
    expect(readSeriesForm(form(), initial)).toEqual({});
    const parsed = parseSeriesForm(form(), initial);
    expect(parsed).toMatchObject({ ok: true, empty: true });
  });

  it('sends only the time and length when only those changed', () => {
    expect(readSeriesForm(form({ startTime: '19:00', durationMinutes: '90' }), initial)).toEqual({
      startTime: '19:00',
      durationMinutes: 90,
    });
  });

  it('sends each of title, description, venue, spots and tags when changed', () => {
    const body = readSeriesForm(
      form({
        title: '  Thursday soccer at Bowness  ',
        description: 'Bring water and shin pads.',
        venueId: VENUE_B,
        minSpots: '6',
        maxSpots: '16',
        tagIds: [TAG_A, TAG_B],
      }),
      initial,
    );
    expect(body).toEqual({
      title: 'Thursday soccer at Bowness',
      description: 'Bring water and shin pads.',
      venueId: VENUE_B,
      minSpots: 6,
      maxSpots: 16,
      tagIds: [TAG_A, TAG_B],
    });
  });

  it('lets a host clear every tag', () => {
    expect(readSeriesForm(form({ tagIds: [] }), initial)).toEqual({ tagIds: [] });
  });

  it('treats the same tags in another order as unchanged', () => {
    const two = { ...initial, tagIds: [TAG_A, TAG_B] };
    expect(readSeriesForm(form({ tagIds: [TAG_B, TAG_A] }), two)).toEqual({});
  });

  it('rejects a title that is too short', () => {
    expect(parseSeriesForm(form({ title: 'ab' }), initial)).toEqual({
      ok: false,
      error: 'errors.event.titleShort',
    });
  });

  it('asks for a venue when it is cleared', () => {
    expect(parseSeriesForm(form({ venueId: '' }), initial)).toEqual({
      ok: false,
      error: 'errors.event.venueRequired',
    });
  });

  it('rejects a minimum above the maximum even when only one side changed', () => {
    expect(parseSeriesForm(form({ minSpots: '20' }), initial)).toEqual({
      ok: false,
      error: 'errors.event.minOverMax',
    });
    expect(parseSeriesForm(form({ maxSpots: '3' }), initial)).toEqual({
      ok: false,
      error: 'errors.event.minOverMax',
    });
  });
});
