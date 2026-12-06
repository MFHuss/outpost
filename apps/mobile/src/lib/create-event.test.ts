import { describe, expect, it } from 'vitest';
import { emptyDraft, startsAtIso, toEventInput } from './create-event';

const VENUE = '3f1c2b9e-8d4a-4c6b-9e2f-1a2b3c4d5e6f';

describe('create event', () => {
  it('reads the picked day and time as Calgary time', () => {
    // 6:30 pm on 8 October is MDT (UTC-6).
    expect(startsAtIso({ year: 2026, month: 10, day: 8 }, { hour: 18, minute: 30 })).toBe(
      '2026-10-09T00:30:00.000Z',
    );
    // The winter offset depends on the host's tzdata (Node 22.23.5 with tzdata 2026e keeps
    // Alberta on UTC-6 all year), so check the result reads back as 6:30 pm in Calgary
    // instead of hardcoding the offset.
    const winter = startsAtIso({ year: 2026, month: 12, day: 8 }, { hour: 18, minute: 30 });
    const shown = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Edmonton',
      hourCycle: 'h23',
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(winter ?? ''));
    expect(shown).toBe('2026-12-08, 18:30');
    expect(startsAtIso(null, { hour: 1, minute: 0 })).toBeUndefined();
  });

  it('builds a valid one-off event', () => {
    const result = toEventInput({
      ...emptyDraft(),
      title: 'Thursday pickup soccer',
      venueId: VENUE,
      day: { year: 2026, month: 10, day: 8 },
      time: { hour: 18, minute: 30 },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        repeat: 'none',
        locationReveal: 'public',
        minSpots: 2,
        maxSpots: 10,
        durationMinutes: 120,
      });
    }
  });

  it('returns i18n keys for what is missing', () => {
    const result = toEventInput({ ...emptyDraft(), minSpots: '12', maxSpots: '4' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.title).toBe('errors.event.titleShort');
      expect(result.errors.venueId).toBe('errors.event.venueRequired');
      expect(result.errors.startsAt).toBeDefined();
    }
  });
});
