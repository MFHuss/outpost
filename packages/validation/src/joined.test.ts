import { describe, expect, it } from 'vitest';
import { joinedMoment, joinsInOneStep, type OneStepEvent } from './joined.js';
import type { WeekEvent } from './week.js';

// Wednesday, May 12, 2027, 10:00 a.m. in Calgary.
const NOW = new Date('2027-05-12T10:00:00-06:00');

describe('joinsInOneStep', () => {
  const frisbee: OneStepEvent = {
    startsAt: '2027-05-15T00:00:00Z',
    status: 'open',
    visibility: 'open',
    price: null,
    spots: { open: 8 },
    viewer: { role: 'none', participationStatus: null },
  };

  it('joins a free, open plan with room, and one the person had left', () => {
    expect(joinsInOneStep(frisbee, NOW)).toBe(true);
    const left = { role: 'participant', participationStatus: 'cancelled' };
    expect(joinsInOneStep({ ...frisbee, viewer: left }, NOW)).toBe(true);
  });

  it.each([
    ['paid', { price: { allInCents: 3300 } }],
    ['price not sent', { price: undefined }],
    ['the host approves each person', { visibility: 'approval' }],
    ['invite only', { visibility: 'invite_link' }],
    ['full', { spots: { open: 0 } }],
    ['started', { startsAt: NOW.toISOString() }],
    ['cancelled', { status: 'cancelled_by_host' }],
    ['a draft', { status: 'draft' }],
    ['hosting', { viewer: { role: 'host', participationStatus: null } }],
    ['already in', { viewer: { role: 'participant', participationStatus: 'going' } }],
    ['asked before', { viewer: { role: 'participant', participationStatus: 'requested' } }],
    ['turned down', { viewer: { role: 'participant', participationStatus: 'declined' } }],
  ])('sends the person to the plan instead: %s', (_, change) => {
    expect(joinsInOneStep({ ...frisbee, ...change }, NOW)).toBe(false);
  });
});

describe('joinedMoment', () => {
  const ski: WeekEvent = {
    id: 'ski',
    startsAt: '2027-05-15T13:00:00Z',
    endsAt: '2027-05-16T00:00:00Z',
    startsAtLocal: '2027-05-15T07:00:00-06:00',
    status: 'open',
    spots: { taken: 7, min: 8 },
    price: { goNoGoAt: '2027-05-14T01:00:00Z' },
    viewer: { role: 'participant', participationStatus: 'going' },
  };
  const moment = (change: Partial<WeekEvent> = {}, now = NOW) =>
    joinedMoment({ ...ski, ...change }, now);

  it('leads with the count while a paid plan is short', () => {
    expect(moment()).toEqual({
      form: 'short',
      inWeek: true,
      decision: { at: '2027-05-14T01:00:00Z', needed: 1 },
    });
    expect(moment({ spots: { taken: 5, min: 8 } }).decision?.needed).toBe(3);
  });

  it('is the plain form at exactly the minimum, with the decision still ahead', () => {
    expect(moment({ spots: { taken: 8, min: 8 } })).toMatchObject({
      form: 'in',
      decision: { needed: 0 },
    });
  });

  it('says nothing about a number once it is confirmed, once the time has passed, or when free', () => {
    const plain = { form: 'in', decision: null };
    expect(moment({ status: 'confirmed' })).toMatchObject(plain);
    expect(moment({}, new Date('2027-05-14T01:00:00Z'))).toMatchObject(plain);
    expect(moment({ price: null, spots: { taken: 2, min: 6 } })).toMatchObject(plain);
  });

  it('is in the week up to the seventh Calgary day', () => {
    // 11 p.m. on Tuesday the 18th in Calgary is already the 19th in UTC.
    expect(moment({ startsAtLocal: '2027-05-18T23:00:00-06:00' }).inWeek).toBe(true);
    expect(moment({ startsAtLocal: '2027-05-19T07:00:00-06:00' }).inWeek).toBe(false);
  });
});
