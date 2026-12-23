import { beforeEach, describe, expect, it, vi } from 'vitest';
import { zonedTimeToUtc } from '@outpost/validation';

const patch = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ PATCH: patch, POST: post }),
  errorKey: () => 'errors.generic',
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));

const { createEvent, updateEvent } = await import('./actions');

// The saved start, 7 pm Calgary time, as the API returns it.
const sevenPm = zonedTimeToUtc(
  { year: 2027, month: 1, day: 14, hour: 19, minute: 0 },
  'America/Edmonton',
);
const ids = {
  eventId: 'e1',
  slug: 'thursday-pickleball',
  coverMediaId: null,
  communityId: null,
  privateKey: null,
  startsAt: sevenPm.toISOString(),
};

function form(time: string) {
  const f = new FormData();
  f.set('title', 'Thursday pickleball');
  f.set('description', 'Bring a paddle. We have spare balls.');
  f.set('venueId', '7f0c2a43-1b8e-4a55-9a4e-2d1b8a6c0e11');
  f.set('date', '2027-01-14');
  f.set('time', time);
  f.set('durationMinutes', '120');
  f.set('minSpots', '4');
  f.set('maxSpots', '8');
  f.set('visibility', 'open');
  f.set('locationReveal', 'public');
  return f;
}

beforeEach(() => {
  patch.mockReset();
  patch.mockResolvedValue({ error: undefined, response: { ok: true } });
  post.mockReset();
});

describe('updateEvent', () => {
  it('leaves an unchanged start out, so a published paid event can still be edited', async () => {
    expect(await updateEvent(ids, {}, form('19:00'))).toBeUndefined();
    const body = patch.mock.calls[0]![1].body;
    expect(body.title).toBe('Thursday pickleball');
    // Undefined keys are dropped from the JSON body.
    expect(body.startsAt).toBeUndefined();
  });

  it('sends the start when the host moved it', async () => {
    await updateEvent(ids, {}, form('19:30'));
    expect(patch.mock.calls[0]![1].body.startsAt).toBe(
      new Date(sevenPm.getTime() + 30 * 60_000).toISOString(),
    );
  });

  it('always sends the arrival note, so a new place never clears it unseen', async () => {
    const f = form('19:00');
    f.set('hostNote', '');
    f.set('arrivalNote', 'Look for the orange toque.');
    f.set('dayPlan', '7:00 p.m. Warm up.\r\n\r\n7:15 p.m. Games.');
    await updateEvent(ids, {}, f);
    expect(patch.mock.calls[0]![1].body).toMatchObject({
      hostNote: null,
      arrivalNote: 'Look for the orange toque.',
      dayPlan: '7:00 p.m. Warm up.\n7:15 p.m. Games.',
    });
  });

  it('names the field a text was refused in', async () => {
    const f = form('19:00');
    f.set('hostNote', 'a'.repeat(81));
    f.set('arrivalNote', 'Map: https://example.com/door');
    f.set('dayPlan', '1\n2\n3\n4\n5\n6\n7');
    expect(await updateEvent(ids, {}, f)).toEqual({
      fieldErrors: {
        hostNote: 'errors.event.hostNoteLong',
        arrivalNote: 'errors.event.noLinks',
        dayPlan: 'errors.event.dayPlanLong',
      },
    });
    expect(patch).not.toHaveBeenCalled();
  });
});

describe('when the API cannot be reached', () => {
  it('answers with a message instead of throwing the form away', async () => {
    patch.mockRejectedValue(new TypeError('fetch failed'));
    post.mockRejectedValue(new TypeError('fetch failed'));
    const error = { error: 'errors.generic' };
    expect(await updateEvent(ids, {}, form('19:00'))).toEqual(error);
    expect(await createEvent('draft', {}, form('19:00'))).toEqual(error);
  });
});
