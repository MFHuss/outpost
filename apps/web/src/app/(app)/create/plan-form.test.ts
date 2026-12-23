import { describe, expect, it } from 'vitest';
import type { WeekEvent } from '@outpost/validation';
import {
  arrivalCheck,
  dayIs,
  goNoGoWhen,
  hostWeek,
  shownToAll,
  tooLong,
  usedLength,
  type PlaceChoice,
} from './plan-form';

const NOW = new Date('2027-05-12T10:00:00-06:00');
const plan = (id: string, date: string, viewer: WeekEvent['viewer']): WeekEvent => ({
  id,
  startsAt: `${date}T19:00:00-06:00`,
  endsAt: `${date}T21:00:00-06:00`,
  startsAtLocal: `${date}T19:00:00-06:00`,
  status: 'open',
  spots: { taken: 1, min: 1 },
  price: null,
  viewer,
});
const going = { role: 'participant', participationStatus: 'going' };

describe('goNoGoWhen', () => {
  it('counts back from the start on Calgary time', () => {
    expect(goNoGoWhen('2027-05-15', '07:00', 36)).toMatch(/^Thursday, May 13.* 7:00 p\.m\.$/);
  });
  it('says nothing without a date or a time', () => {
    expect(goNoGoWhen('', '07:00', 36)).toBeUndefined();
    expect(goNoGoWhen('2027-05-15', '', 36)).toBeUndefined();
  });
});

describe('the host’s week', () => {
  const home = {
    yours: [
      plan('games', '2027-05-13', going),
      plan('pottery', '2027-05-14', { role: 'participant', participationStatus: 'requested' }),
    ],
    events: [plan('frisbee', '2027-05-15', { role: 'none' })],
  };

  it('says a day is clear, or how many plans the host is in for', () => {
    const week = hostWeek(home, NOW);
    expect(dayIs(week, '2027-05-13')).toBe(1);
    // Friends have something on, the host does not.
    expect(dayIs(week, '2027-05-15')).toBe('clear');
  });

  it('says nothing about a day with only a request, a day past the week, or without Home', () => {
    expect(dayIs(hostWeek(home, NOW), '2027-05-14')).toBeNull();
    expect(dayIs(hostWeek(home, NOW), '2027-05-30')).toBeNull();
    const unknown = hostWeek(undefined, NOW);
    expect(unknown.days).toHaveLength(7);
    expect(dayIs(unknown, '2027-05-13')).toBeNull();
  });

  it('does not count the event being edited against its own day', () => {
    expect(dayIs(hostWeek(home, NOW, 'games'), '2027-05-13')).toBe('clear');
  });
});

describe('arrivalCheck', () => {
  const home: PlaceChoice = {
    privateMode: true,
    privateAddress: '12 Example Lane NE',
    area: { name: 'Bridgeland', lat: 51.05, lng: -114.04 },
    venue: null,
    locationReveal: 'after_approval',
  };
  const hall: PlaceChoice = {
    privateMode: false,
    privateAddress: '',
    area: null,
    venue: { id: 'hall' },
    locationReveal: 'public',
  };
  const NOTE = 'Buzz 204 and come up.';

  it('asks for a look when the place changes, and says when strangers will read it', () => {
    expect(arrivalCheck(home, hall, NOTE)).toEqual({ moved: true, opened: true });
    expect(arrivalCheck(home, { ...home, privateAddress: '9 Other St NE' }, NOTE)).toEqual({
      moved: true,
      opened: false,
    });
    expect(arrivalCheck(hall, { ...hall, venue: { id: 'park' } }, NOTE)).toEqual({
      moved: true,
      opened: false,
    });
  });

  it('asks when a hidden place is shown to everyone', () => {
    const hidden: PlaceChoice = { ...hall, locationReveal: 'after_approval' };
    expect(arrivalCheck(hidden, hall, NOTE)).toEqual({ moved: false, opened: true });
  });

  it('stays quiet with no note, no change, or a place still being picked', () => {
    const quiet = { moved: false, opened: false };
    expect(arrivalCheck(home, hall, '  ')).toEqual(quiet);
    expect(arrivalCheck(hall, { ...hall }, NOTE)).toEqual(quiet);
    expect(arrivalCheck(hall, { ...hall, venue: null }, NOTE)).toEqual(quiet);
  });

  it('knows who can read the note', () => {
    expect(shownToAll(hall)).toBe(true);
    // A private place is never shown to all, whatever the other choice says.
    expect(shownToAll({ ...home, locationReveal: 'public' })).toBe(false);
  });
});

describe('the lengths of the three texts', () => {
  it('follows the API: a note over 80, a seventh step, a step over 60', () => {
    expect(tooLong('hostNote', 'a'.repeat(80))).toBeUndefined();
    expect(tooLong('hostNote', 'a'.repeat(81))).toBe('errors.event.hostNoteLong');
    expect(tooLong('arrivalNote', 'a'.repeat(281))).toBe('errors.event.arrivalNoteLong');
    expect(tooLong('dayPlan', '1\n2\n3\n4\n5\n\n6\n')).toBeUndefined();
    expect(tooLong('dayPlan', '1\n2\n3\n4\n5\n6\n7')).toBe('errors.event.dayPlanLong');
    expect(tooLong('dayPlan', 'a'.repeat(61))).toBe('errors.event.dayPlanLong');
  });
  it('leaves a link to the server, so nobody is corrected halfway through a word', () => {
    expect(tooLong('hostNote', 'See https://example.com')).toBeUndefined();
  });
  it('counts what is stored', () => {
    expect(usedLength(' We wait \n at the lifts. ')).toBe('We wait at the lifts.'.length);
  });
});
