import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { stripDays } from '@outpost/validation';
import {
  dayLine,
  dayName,
  decisionLines,
  homeWeek,
  onNowLine,
  openUntil,
  spareDay,
  untilNextDay,
  type Plan,
} from './home-week';

/** Wednesday, May 12, 2027, 9:00 a.m. in Calgary. */
const NOW = new Date('2027-05-12T15:00:00Z');
const GOING = { role: 'participant', participationStatus: 'going' };

/** A plan as the API sends it. `at` is Calgary's clock, "2027-05-14T18:00". */
const plan = (title: string, at: string, over: object = {}, hours = 2) => {
  const start = new Date(`${at}:00-06:00`);
  const end = new Date(start.getTime() + hours * 3_600_000);
  const local = (d: Date) =>
    `${new Date(d.getTime() - 6 * 3_600_000).toISOString().slice(0, 19)}-06:00`;
  return {
    id: title,
    slug: title,
    title,
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    startsAtLocal: local(start),
    endsAtLocal: local(end),
    timezone: 'America/Edmonton',
    status: 'open',
    spots: { taken: 6, min: 8, max: 11, open: 5 },
    price: null,
    viewer: { role: 'none', participationStatus: null },
    ...over,
  } as unknown as Plan;
};
const home = (over: Partial<Schemas['HomeDto']> = {}): Schemas['HomeDto'] => ({
  yours: [],
  events: [],
  announcements: [],
  openToPlans: [],
  newHere: false,
  picks: [],
  ...over,
});
const community = (name: string, role = 'none') =>
  ({ id: name, name, viewer: { role } }) as unknown as Schemas['CommunitySummaryDto'];
const words = (line: { text: string }[]) => line.map((w) => w.text).join(' ');

const games = plan('Board games', '2027-05-13T19:00', { viewer: GOING });
const ski = plan('Ski day', '2027-05-15T07:00', { price: { goNoGoAt: '2027-05-14T01:00:00Z' } });
const coffee = plan('Coffee', '2027-05-15T10:30');

describe('homeWeek', () => {
  it('says something about a day only when that adds to its cards', () => {
    const { days } = homeWeek(home({ yours: [games], events: [ski, coffee] }), [], NOW);
    expect(words(dayLine(days[0]!))).toBe('Today. Nothing on.');
    expect(dayLine(days[1]!)).toEqual([]);
    expect(words(dayLine(days[2]!))).toBe('Nothing yet from your people.');
    expect(words(dayLine(days[3]!))).toBe('Open. 2 plans from your people.');
    expect(dayName(days[0]!)).toBe('Today, Wednesday, May 12');
    expect(dayName(days[3]!)).toBe('Saturday, May 15');
    // Tuesday is the last empty day, and today is never the spare one.
    expect(spareDay(days)).toBe('2027-05-18');
    expect(decisionLines(days[1]!.decisions[0]!)).toEqual({
      title: '7:00 p.m. Go or no-go for Ski day.',
      detail: 'Needs 2 more by then.',
    });
  });

  it('gives a new person picks on their days, with the list each came from', () => {
    const picks: Schemas['HomePickDto'][] = [
      { event: coffee, reason: 'for_you' },
      { event: plan('Started', '2027-05-12T08:00'), reason: 'popular' },
    ];
    const some = ['A', 'B', 'C', 'D'].map((name) => community(name));
    const week = homeWeek(
      home({ newHere: true, picks }),
      [community('Mine', 'member'), ...some],
      NOW,
    );
    expect(week.dayOne).toBe(true);
    expect(week.pickDays.map((d) => d.date)).toEqual(['2027-05-15']);
    expect(week.pickReasons.get('Coffee')).toBe(t('explore.forYou'));
    expect(week.communities.map((c) => c.name)).toEqual(['A', 'B', 'C']);
    // Nothing from Explore counts as being from their people.
    expect(stripDays(week).every((d) => !d.people)).toBe(true);
  });

  it('is an ordinary week once a new person has a plan, with communities still offered', () => {
    const week = homeWeek(home({ newHere: true, yours: [games] }), [community('A')], NOW);
    expect(week.dayOne).toBe(false);
    expect(week.communities).toHaveLength(1);
    expect(homeWeek(home({ yours: [games] }), [community('A')], NOW).communities).toEqual([]);
  });
});

describe('times', () => {
  it('says a plan from last night is still on, and the day when it runs on past tomorrow', () => {
    const late = plan('Late show', '2027-05-12T21:00', {}, 5);
    expect(onNowLine(late, NOW)).toBeUndefined();
    expect(onNowLine(late, new Date('2027-05-13T06:30:00Z'))).toBe('On now, until 2:00 a.m.');
    const camp = plan('Camp', '2027-05-12T08:00', {}, 60);
    expect(onNowLine(camp, NOW)).toMatch(/^On now, until Fri\.?, May 14, 8:00 p\.m\.$/);
  });

  it('says until when a friend is open to plans, by Calgary’s clock', () => {
    expect(openUntil('2027-05-16T03:00:00Z', NOW)).toMatch(/^Until Sat\.?, 9:00 p\.m\.$/);
    expect(openUntil('2027-05-28T03:00:00Z', NOW)).toMatch(/^Until May 27, 9:00 p\.m\.$/);
  });

  it('waits until a second past Calgary’s midnight', () => {
    expect(NOW.getTime() + untilNextDay(NOW)).toBe(Date.parse('2027-05-13T06:00:01Z'));
  });
});
