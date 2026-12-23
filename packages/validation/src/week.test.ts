import { afterEach, describe, expect, it, vi } from 'vitest';
import { toZonedIso } from './time.js';
import {
  buildWeek,
  dayItems,
  dayWords,
  formatWeekDate,
  isOnNow,
  notedPlans,
  stripDays,
  weekDays,
  type WeekEvent,
} from './week.js';

const CALGARY = 'America/Edmonton';
/** Wednesday, May 12, 2027, 10:00 a.m. in Calgary. */
const NOW = new Date('2027-05-12T10:00:00-06:00');
const HOUR = 3_600_000;

type Plan = WeekEvent & { title: string };

/** A plan as the API sends it: UTC instants, plus its own wall clock. */
function plan(start: string, o: Partial<Plan> & { hours?: number } = {}): Plan {
  const { hours = 2, ...rest } = o;
  const startsAt = new Date(start);
  return {
    id: rest.id ?? rest.title ?? start,
    title: 'Board games and tea',
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + hours * HOUR).toISOString(),
    startsAtLocal: toZonedIso(startsAt, CALGARY),
    status: 'open',
    spots: { taken: 5, min: 1 },
    price: null,
    viewer: { role: 'none', participationStatus: null },
    ...rest,
  };
}
const going = { viewer: { role: 'participant', participationStatus: 'going' } };
const paid = (goNoGoAt: string | null, taken = 6, min = 8) => ({
  price: { goNoGoAt: goNoGoAt && new Date(goNoGoAt).toISOString() },
  spots: { taken, min },
});

const week = (o: { yours?: Plan[]; events?: Plan[]; now?: Date }) =>
  buildWeek({ yours: o.yours ?? [], events: o.events ?? [], now: o.now ?? NOW });
/** Where a plan landed: its date, 'later', or null when it is not shown. */
function placeOf(w: ReturnType<typeof week>, id: string): string | null {
  const day = w.days.find((d) => [...d.mine, ...d.people].some((e) => e.id === id));
  return day?.date ?? (w.later.some((e) => e.id === id) ? 'later' : null);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('weekDays', () => {
  it('is seven dates from today', () => {
    expect(weekDays(NOW)).toEqual([
      '2027-05-12',
      '2027-05-13',
      '2027-05-14',
      '2027-05-15',
      '2027-05-16',
      '2027-05-17',
      '2027-05-18',
    ]);
  });

  it('runs over the year end and a leap day', () => {
    expect(weekDays(new Date('2026-12-29T12:00:00-06:00'))).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
    ]);
    expect(weekDays(new Date('2028-02-27T12:00:00-06:00')).slice(0, 4)).toEqual([
      '2028-02-27',
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
  });

  it('changes at Calgary midnight and at no other minute around it', () => {
    const midnight = Date.parse('2027-05-13T00:00:00-06:00');
    for (let m = -90; m <= 90; m++) {
      const days = weekDays(new Date(midnight + m * 60_000));
      expect(days[0], `${m} minutes from midnight`).toBe(m < 0 ? '2027-05-12' : '2027-05-13');
      expect(new Set(days).size).toBe(7);
    }
    expect(weekDays(new Date(midnight - 1))[0]).toBe('2027-05-12');
  });

  // Alberta's last two clock changes, then the dates it no longer changes on.
  it.each([
    ['2025-10-31T23:30:00-06:00', '2025-10-31', '2025-11-06'],
    ['2025-11-02T23:30:00-07:00', '2025-11-02', '2025-11-08'],
    ['2026-03-07T23:30:00-07:00', '2026-03-07', '2026-03-13'],
    ['2026-03-08T00:30:00-07:00', '2026-03-08', '2026-03-14'],
    ['2026-11-01T23:30:00-06:00', '2026-11-01', '2026-11-07'],
    ['2027-03-14T00:30:00-06:00', '2027-03-14', '2027-03-20'],
  ])('neither skips nor repeats a day near a clock change (%s)', (now, first, last) => {
    const days = weekDays(new Date(now));
    expect([days[0], days[6], new Set(days).size]).toEqual([first, last, 7]);
  });

  it('is right on a runtime whose own data still has Calgary changing clocks (ADR 0035)', () => {
    // Half past midnight on December 24. The old rules say 11:30 p.m. on the 23rd.
    const Real = Intl.DateTimeFormat;
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
      const timeZone = options?.timeZone === CALGARY ? 'America/Denver' : options?.timeZone;
      return new Real(locales, { ...options, timeZone });
    });
    expect(weekDays(new Date('2026-12-24T00:30:00-06:00'))[0]).toBe('2026-12-24');
  });
});

describe('buildWeek', () => {
  it('gives seven empty days for empty input', () => {
    const w = week({});
    expect(w.days).toHaveLength(7);
    expect(w.days.map((d) => d.isToday)).toEqual([true, ...Array<boolean>(6).fill(false)]);
    expect(w.days.every((d) => !d.mine.length && !d.people.length && !d.decisions.length)).toBe(
      true,
    );
    expect([w.later, w.peopleCount]).toEqual([[], 0]);
  });

  it('puts 11:30 p.m. and 12:30 a.m. on different days', () => {
    const w = week({
      yours: [plan('2027-05-14T23:30:00-06:00', { id: 'late', ...going })],
      events: [plan('2027-05-15T00:30:00-06:00', { id: 'after' })],
    });
    expect(placeOf(w, 'late')).toBe('2027-05-14');
    expect(placeOf(w, 'after')).toBe('2027-05-15');
  });

  it('ends after day seven: the last minute is in, midnight goes to later', () => {
    const w = week({
      events: [
        plan('2027-05-18T23:59:00-06:00', { id: 'in' }),
        plan('2027-05-19T00:00:00-06:00', { id: 'out' }),
      ],
    });
    expect(placeOf(w, 'in')).toBe('2027-05-18');
    expect(placeOf(w, 'out')).toBe('later');
    expect(w.peopleCount).toBe(1);
  });

  it('lists later with the person’s own plans first, each soonest first', () => {
    const w = week({
      yours: [
        plan('2027-06-02T18:00:00-06:00', { id: 'mine2', ...going }),
        plan('2027-05-30T18:00:00-06:00', { id: 'mine1', ...going }),
      ],
      events: [plan('2027-05-20T18:00:00-06:00', { id: 'theirs' })],
    });
    expect(w.later.map((e) => e.id)).toEqual(['mine1', 'mine2', 'theirs']);
  });

  it('keeps a plan of the person’s that is still running under today, and only once', () => {
    const w = week({
      yours: [
        plan('2027-05-11T22:00:00-06:00', { id: 'since yesterday', hours: 16, ...going }),
        plan('2027-05-10T09:00:00-06:00', { id: 'camping', hours: 96, ...going }),
        plan('2027-05-14T17:00:00-06:00', { id: 'weekend', hours: 48, ...going }),
        plan('2027-05-12T07:00:00-06:00', { id: 'over', hours: 3, ...going }),
      ],
    });
    expect(w.days[0]!.mine.map((e) => e.id)).toEqual(['camping', 'since yesterday']);
    expect(placeOf(w, 'weekend')).toBe('2027-05-14');
    expect(w.days.flatMap((d) => d.mine)).toHaveLength(3);
    // Ends at this minute: over.
    expect(placeOf(w, 'over')).toBeNull();
  });

  it('treats a plan that starts right now as started: on now if it is theirs, gone if not', () => {
    const start = NOW.toISOString();
    const mine = plan(start, { id: 'mine', ...going });
    const w = week({ yours: [mine], events: [plan(start, { id: 'people' })] });
    expect(placeOf(w, 'mine')).toBe('2027-05-12');
    expect(placeOf(w, 'people')).toBeNull();
    expect(isOnNow(mine, NOW)).toBe(true);
    expect(isOnNow(mine, new Date(NOW.getTime() - 60_000))).toBe(false);
    expect(isOnNow(mine, new Date(mine.endsAt))).toBe(false);
  });

  it('gives the same days whatever zone the device is in', () => {
    const input = {
      yours: [plan('2027-05-14T23:30:00-06:00', { id: 'late', ...going })],
      events: [
        plan('2027-05-15T00:30:00-06:00', {
          id: 'paid',
          ...paid('2027-05-13T23:45:00-06:00'),
        }),
      ],
      now: new Date('2027-05-12T23:50:00-06:00'),
    };
    const zones: [string, number][] = [
      ['Pacific/Kiritimati', -840],
      ['Asia/Karachi', -300],
      ['America/Toronto', 300],
      ['Pacific/Pago_Pago', 660],
    ];
    const days = zones.map(([zone, offset]) => {
      vi.stubEnv('TZ', zone);
      // The device really is in that zone.
      expect(new Date(2027, 0, 1).getTimezoneOffset()).toBe(offset);
      const w = week(input);
      return [
        w.days[0]!.date,
        placeOf(w, 'late'),
        placeOf(w, 'paid'),
        w.days.find((d) => d.decisions.length)?.date,
        formatWeekDate(w.days[0]!.date, { weekday: 'long', day: 'numeric' }),
      ];
    });
    for (const d of days) expect(d).toEqual(days[0]);
    expect(days[0]!.slice(0, 4)).toEqual(['2027-05-12', '2027-05-14', '2027-05-15', '2027-05-13']);
  });

  it('never loses or moves a plan at any minute around midnight', () => {
    // 11:55 p.m. to 1:55 a.m., tomorrow evening and a deadline tomorrow at noon.
    const late = plan('2027-05-12T23:55:00-06:00', { id: 'late', ...going });
    const evening = plan('2027-05-13T19:00:00-06:00', {
      id: 'evening',
      ...paid('2027-05-13T12:00:00-06:00'),
    });
    const from = Date.parse('2027-05-12T23:00:00-06:00');
    for (let m = 0; m <= 120; m++) {
      const now = new Date(from + m * 60_000);
      const w = week({ yours: [late], events: [evening], now });
      const at = `${m} minutes after 11 p.m.`;
      expect(placeOf(w, 'late'), at).toBe(m < 60 ? '2027-05-12' : '2027-05-13');
      expect(placeOf(w, 'evening'), at).toBe('2027-05-13');
      expect(w.days.find((d) => d.decisions.length)?.date, at).toBe('2027-05-13');
      expect(isOnNow(late, now), at).toBe(m >= 55);
    }
  });

  it('drops drafts, called-off plans of other people, and a plan already in yours', () => {
    const both = plan('2027-05-13T19:00:00-06:00', { id: 'both', ...going });
    const w = week({
      yours: [
        both,
        plan('2027-05-13T19:00:00-06:00', { id: 'draft', status: 'draft' }),
        plan('2027-05-13T20:00:00-06:00', { id: 'mine off', status: 'cancelled_by_host' }),
      ],
      events: [
        both,
        plan('2027-05-13T19:00:00-06:00', { id: 'theirs off', status: 'cancelled_by_host' }),
      ],
    });
    expect(w.days[1]!.mine.map((e) => e.id)).toEqual(['both', 'mine off']);
    expect(w.days[1]!.people).toEqual([]);
    expect(w.peopleCount).toBe(0);
  });
});

describe('go/no-go moments', () => {
  const trip = (id: string, o: Partial<Plan>) => plan('2027-05-22T07:00:00-06:00', { id, ...o });

  it('shows on the deadline’s day even when the plan is beyond the week', () => {
    const w = week({ events: [trip('ski', paid('2027-05-13T19:00:00-06:00'))] });
    expect(placeOf(w, 'ski')).toBe('later');
    expect(w.days[1]!.decisions.map((d) => [d.event.id, d.needed])).toEqual([['ski', 2]]);
  });

  it('needs nobody more once enough are in', () => {
    const w = week({ events: [trip('ski', paid('2027-05-13T19:00:00-06:00', 9))] });
    expect(w.days[1]!.decisions[0]!.needed).toBe(0);
  });

  it('is not there once passed, confirmed, beyond the week, or for a free plan', () => {
    const w = week({
      yours: [trip('confirmed', { ...paid('2027-05-13T19:00:00-06:00'), status: 'confirmed' })],
      events: [
        trip('passed', paid(NOW.toISOString())),
        trip('far', paid('2027-05-19T00:00:00-06:00')),
        trip('unset', paid(null)),
        trip('free', {}),
      ],
    });
    expect(w.days.flatMap((d) => d.decisions)).toEqual([]);
  });

  it('mixes with the person’s plans by time, the plan first at the same minute', () => {
    const w = week({
      yours: [
        plan('2027-05-13T19:00:00-06:00', { id: 'games', ...going }),
        plan('2027-05-13T08:00:00-06:00', { id: 'run', ...going }),
      ],
      events: [
        trip('ski', paid('2027-05-13T19:00:00-06:00')),
        trip('hike', paid('2027-05-13T12:00:00-06:00')),
      ],
    });
    expect(
      dayItems(w.days[1]!).map((i) =>
        i.kind === 'plan' ? i.event.id : `? ${i.decision.event.id}`,
      ),
    ).toEqual(['run', '? hike', 'games', '? ski']);
  });
});

describe('stripDays', () => {
  it('counts only going and hosting as in', () => {
    const at = '2027-05-13T19:00:00-06:00';
    const as = (id: string, role: string, participationStatus: string | null, status = 'open') =>
      plan(at, { id, status, viewer: { role, participationStatus } });
    const w = week({
      yours: [
        as('going', 'participant', 'going'),
        as('hosting', 'host', null),
        as('asked', 'participant', 'requested'),
        as('waiting', 'participant', 'waitlisted'),
        as('off', 'participant', 'going', 'cancelled_by_host'),
      ],
      events: [plan('2027-05-13T20:00:00-06:00', { id: 'people' })],
    });
    expect(w.days[1]!.mine).toHaveLength(5);
    expect(stripDays(w)[1]).toEqual({
      date: '2027-05-13',
      isToday: false,
      in: 2,
      people: 1,
      decisions: 0,
    });
  });
});

describe('formatWeekDate', () => {
  it('writes the date it was given', () => {
    const long = { weekday: 'long', month: 'long', day: 'numeric' } as const;
    expect(formatWeekDate('2027-05-13', long)).toBe('Thursday, May 13');
    expect(formatWeekDate('2027-01-01', long)).toBe('Friday, January 1');
  });
});

describe('dayWords', () => {
  const words = (o: Parameters<typeof week>[0], day = 1) =>
    dayWords(week(o).days[day]!).map((w) => ('count' in w ? `${w.key} ${w.count}` : w.key));
  const at = (hour: number, o: Partial<Plan> = {}) =>
    plan(`2027-05-13T${hour}:00:00-06:00`, { id: String(hour), ...o });
  const own = (participationStatus: string) =>
    at(12, { viewer: { role: 'participant', participationStatus } });

  it('says when nothing is on, today in its own words', () => {
    expect(words({}, 0)).toEqual(['today', 'nothingOn']);
    expect(words({})).toEqual(['nothingFromPeople']);
  });

  it('calls a day open only with a choice to make and nothing of the person’s own', () => {
    const two = [at(18), at(19)];
    expect(words({ events: [at(18)] })).toEqual(['people 1']);
    expect(words({ events: two })).toEqual(['open', 'people 2']);
    expect(words({ yours: [own('going')], events: two })).toEqual(['in 1', 'people 2']);
    expect(words({ yours: [own('requested')], events: two })).toEqual(['people 2']);
  });

  it('names a go/no-go when it is all there is, and never says "in" for a request', () => {
    const later = plan('2027-05-15T07:00:00-06:00', paid('2027-05-13T19:00:00-06:00'));
    expect(words({ events: [later] })).toEqual(['decision 1']);
    expect(words({ yours: [own('requested')] })).toEqual([]);
  });
});

describe('notedPlans', () => {
  it('is the first two first plans of a day with a note, so never more than two', () => {
    const noted = (id: string, day: number, hour: number, hostNote: string | null = 'Hi') => ({
      ...plan(`2027-05-${day}T${hour}:00:00-06:00`, { id }),
      hostNote,
    });
    const { days } = buildWeek({
      yours: [],
      events: [
        noted('none', 13, 18, null),
        noted('first', 14, 18),
        noted('second in its day', 14, 19),
        noted('second', 15, 18),
        noted('third', 16, 18),
      ],
      now: NOW,
    });
    expect([...notedPlans(days)]).toEqual(['first', 'second']);
  });
});
