import { describe, expect, it } from 'vitest';
import { t } from '@outpost/i18n';
import {
  commitBarText,
  confirmsJoin,
  countLines,
  decisionLine,
  leaveCost,
  leavingLine,
  moneyLine,
  priceText,
  promisesNoCharge,
  timelineSteps,
  type PageEvent,
  type PagePayment,
  type Viewer,
} from './event-page.js';

const NOW = new Date('2027-05-12T18:00:00Z');
// The locale file folds "p.m.." into one full stop.
const DECIDED = 'Thu, 7:00 p.m.';

type Over = Omit<Partial<PageEvent>, 'viewer' | 'spots'> & {
  viewer?: Partial<PageEvent['viewer']>;
  spots?: Partial<PageEvent['spots']>;
};

/** Sam's ski day: $33 all in, 6 of 11 in, happens with 8, decided Thursday at 7. */
const paid = ({ viewer, spots, ...over }: Over = {}) =>
  ({
    status: 'open',
    visibility: 'open',
    startsAt: '2027-05-15T13:00:00Z',
    endsAt: '2027-05-16T00:00:00Z',
    startsAtLocal: '2027-05-15T07:00:00-06:00',
    endsAtLocal: '2027-05-15T18:00:00-06:00',
    timezone: 'America/Edmonton',
    joinNeedsInvite: false,
    place: { name: 'Sunalta LRT station', address: '1620 10 Ave SW' },
    placeName: 'Sunalta LRT station',
    placePrivate: false,
    host: { displayName: 'Sam', username: 'sam' },
    price: {
      priceCents: 3000,
      serviceFeeCents: 300,
      allInCents: 3300,
      currency: 'CAD',
      refundPolicy: 'half',
      goNoGoAt: '2027-05-14T01:00:00Z',
    },
    dayPlan: [],
    spots: { taken: 6, min: 8, max: 11, open: 5, ...spots },
    viewer: { role: 'none', participationStatus: null, ...viewer },
    ...over,
  }) as unknown as PageEvent;
const free = (over: Over = {}) => paid({ price: null, ...over });

const mine = (m: Partial<PagePayment> = {}) =>
  ({ status: 'none', joinPriceCents: 3300, paymentChecking: false, ...m }) as PagePayment;
const visitor: Viewer = { kind: 'visitor', mine: null };
const member = (m?: Partial<PagePayment>): Viewer => ({ kind: 'member', mine: m ? mine(m) : null });

const keys = (e: PageEvent, v: Viewer = visitor) => timelineSteps(e, v, NOW).map((s) => s.key);
const texts = (e: PageEvent, m: PagePayment | null = null) =>
  countLines(e, m, NOW).map((l) => l.text);

describe('the go/no-go line, which the manage page shows too', () => {
  it('says how many are missing, then that enough are in, then that it is on', () => {
    expect(decisionLine(paid(), NOW)?.text).toBe(`Needs 2 more by ${DECIDED}`);
    expect(decisionLine(paid({ spots: { taken: 8 } }), NOW)?.text).toBe(
      `Enough people are in. It's decided ${DECIDED}`,
    );
    expect(decisionLine(paid({ status: 'confirmed' }), NOW)?.text).toBe("It's happening");
  });

  it('says nothing for a free plan, or one that is called off', () => {
    expect(decisionLine(free(), NOW)).toBeNull();
    expect(decisionLine(paid({ status: 'cancelled_by_host' }), NOW)).toBeNull();
  });
});

describe('what happens, in order', () => {
  it('has the money and the day for a paid plan still open', () => {
    expect(keys(paid({ dayPlan: ['9:00 a.m. First runs'] }))).toEqual([
      'in',
      'decision',
      'meet',
      'day-0',
    ]);
  });

  it('drops "say you\'re in" for someone who is, and go or no-go once it is decided', () => {
    expect(keys(paid(), member({ status: 'going' }))).toEqual(['decision', 'meet']);
    expect(keys(paid({ status: 'confirmed' }))).toEqual(['meet']);
  });

  it('is left out for a free plan with no day plan, and once it is over or called off', () => {
    expect(keys(free())).toEqual([]);
    expect(keys(free({ dayPlan: ['Warm up'] }))).toEqual(['meet', 'day-0']);
    for (const status of ['cancelled_by_host', 'not_happening', 'completed'] as const) {
      expect(keys(paid({ status }))).toEqual([]);
    }
    expect(keys(paid({ status: 'confirmed', endsAt: '2027-05-12T17:00:00Z' }))).toEqual([]);
  });

  it('says "your card" only to someone it would be charged to', () => {
    const body = (e: PageEvent, v: Viewer) =>
      timelineSteps(e, v, NOW).find((s) => s.key === 'decision')!.body;
    const yours = t('eventPage.decisionBody', { count: 8, amount: '$33.00' });
    const others = t('eventPage.decisionBodyOthers', { count: 8, amount: '$33.00' });
    expect(body(paid(), visitor)).toBe(yours);
    expect(body(paid(), member({ status: 'going', amountCents: 3300 }))).toBe(yours);
    expect(body(paid({ viewer: { role: 'host' } }), member())).toBe(others);
    expect(body(paid(), member({ status: 'waitlisted' }))).toBe(others);
    expect(body(paid(), member({ status: 'going', paymentState: 'hold_failed' }))).toBe(others);
  });

  it('names a private place by its address, and a hidden one not at all', () => {
    const meet = (e: PageEvent) => timelineSteps(e, visitor, NOW).find((s) => s.key === 'meet')!;
    expect(meet(paid()).title).toBe('Meet at Sunalta LRT station');
    const priv = { placePrivate: true, placeName: 'Near Bridgeland' };
    const place = { name: 'Private place', address: '12 Example St NE' } as PageEvent['place'];
    expect(meet(paid({ ...priv, place })).title).toBe('Meet at 12 Example St NE');
    expect(meet(paid({ ...priv, place: null }))).toMatchObject({
      title: t('eventPage.meetUp'),
      body: t('event.locationHidden'),
    });
  });
});

describe('the line under the count', () => {
  it('says how many a paid plan needs, that enough are in, or that it is on', () => {
    expect(texts(paid())).toEqual([`Needs 2 more by ${DECIDED}`]);
    expect(texts(paid({ spots: { taken: 9, open: 2 } }))).toEqual([
      t('planCard.enoughIn', { when: DECIDED }),
    ]);
    expect(texts(paid({ status: 'confirmed' }))).toEqual([t('event.happening')]);
  });

  it('offers the waitlist only to someone with no place', () => {
    const full = paid({ status: 'confirmed', spots: { taken: 11, open: 0 } });
    expect(texts(full)).toEqual([t('event.happening'), t('event.full')]);
    expect(texts(full, mine({ status: 'going' }))).toEqual([
      t('event.happening'),
      t('event.fullFree'),
    ]);
    expect(texts(free({ spots: { taken: 11, open: 0 } }))).toEqual([t('event.fullFree')]);
  });

  it('says what a free plan hopes for, but not to its host, and nothing after the start', () => {
    expect(texts(free())).toEqual([t('planCard.hopingFor', { name: 'Sam', min: 8 })]);
    expect(texts(free({ viewer: { role: 'host' } }))).toEqual([t('event.spotsLeft', { count: 5 })]);
    expect(texts(paid({ startsAt: '2027-05-12T17:00:00Z' }))).toEqual([]);
  });
});

describe('"You won\'t be charged unless it happens"', () => {
  it('is said while the plan is open, never once it is on or while a payment is being checked', () => {
    expect(promisesNoCharge(paid(), null, NOW)).toBe(true);
    expect(promisesNoCharge(paid(), mine({ status: 'going' }), NOW)).toBe(true);
    expect(promisesNoCharge(paid({ status: 'confirmed' }), null, NOW)).toBe(false);
    expect(promisesNoCharge(paid(), mine({ paymentChecking: true }), NOW)).toBe(false);
    expect(promisesNoCharge(paid({ viewer: { role: 'host' } }), null, NOW)).toBe(false);
    expect(promisesNoCharge(free(), null, NOW)).toBe(false);
  });

  // The event alone can't tell: the API leaves viewer.paymentChecking out for a hold.
  it.each(['going', 'waitlisted', 'cancelled'] as const)(
    'is not said to someone %s whose payment has not been read, here, in the bar or in the steps',
    (participationStatus) => {
      const event = paid({ viewer: { role: 'participant', participationStatus } });
      expect(promisesNoCharge(event, null, NOW)).toBe(false);
      expect(keys(event, member())).not.toContain('in');
      expect(commitBarText(event, member(), NOW)?.note).not.toBe(t('pay.noChargeUnless'));
      // Read, with nothing being checked: it is true again.
      expect(promisesNoCharge(event, mine({ status: participationStatus }), NOW)).toBe(true);
    },
  );
});

describe('the commit bar', () => {
  const bar = (e: PageEvent, v: Viewer = visitor, ready = true) => commitBarText(e, v, NOW, ready);

  it('has the price, what it means now, and the way in', () => {
    expect(bar(paid())).toEqual({
      price: '$33 all in',
      note: t('pay.noChargeUnless'),
      label: t('event.commit'),
    });
    // Confirmed: joining charges at once, so no promise. The fee paid before isn't asked again.
    expect(bar(paid({ status: 'confirmed' }), member({ joinPriceCents: 3000 }))).toMatchObject({
      price: '$30 all in',
      note: t('event.happening'),
    });
    expect(bar(paid(), member({ paymentChecking: true }))!.note).toBe('6 of 11 in');
    expect(bar(paid({ spots: { open: 0 } }))).toMatchObject({
      note: t('event.fullFree'),
      label: t('pay.joinWaitlist'),
    });
    expect(bar(free({ visibility: 'approval' }))!.label).toBe(t('event.askToJoin'));
  });

  it('is there again for someone who gave their spot up', () => {
    expect(bar(paid(), member({ status: 'cancelled' }))).not.toBeNull();
    expect(bar(free({ viewer: { participationStatus: 'cancelled' } }), member())).not.toBeNull();
  });

  it('is absent for anyone with a spot, a host, and a plan that cannot be joined', () => {
    for (const participationStatus of ['going', 'requested', 'declined'] as const) {
      expect(bar(free({ viewer: { participationStatus } }), member())).toBeNull();
    }
    expect(bar(paid(), member({ status: 'going' }))).toBeNull();
    expect(bar(paid(), member({ status: 'waitlisted' }))).toBeNull();
    expect(bar(paid({ viewer: { role: 'host' } }), member())).toBeNull();
    expect(bar(paid({ status: 'cancelled_by_host' }))).toBeNull();
    expect(bar(paid({ startsAt: '2027-05-12T17:00:00Z' }))).toBeNull();
    expect(bar(paid({ joinNeedsInvite: true }), member({}))).toBeNull();
    expect(bar(free({ spots: { open: 0 } }))).toBeNull();
    // Payments off, suspended, or the read failed: the panel has nothing to offer.
    expect(bar(paid(), member(), false)).toBeNull();
  });
});

describe('what leaving costs', () => {
  it('is free until go or no-go, then the policy, and never the fee back', () => {
    expect(leavingLine(paid(), null, NOW)).toBe(
      `Change of plans? Leaving is free until ${DECIDED} After that, the refund policy is: Half back once it's confirmed. The Outpost fee isn't refunded.`,
    );
    expect(leavingLine(paid({ status: 'confirmed' }), null, NOW)).toBe(
      `Refund policy: Half back once it's confirmed. ${t('pay.feeNotRefunded')}`,
    );
    expect(leavingLine(free(), null, NOW)).toBeNull();
    expect(leavingLine(paid({ status: 'cancelled_by_host' }), null, NOW)).toBeNull();
  });
});

describe('what leaving costs while a payment is being checked', () => {
  const event = paid({ viewer: { role: 'participant', participationStatus: 'going' } });

  it('is not called free, on the event page or after joining, nor before the payment is read', () => {
    const checking = mine({ status: 'going', paymentState: 'held', paymentChecking: true });
    expect(leavingLine(event, checking, NOW)).toBeNull();
    expect(leaveCost(event, checking, NOW)).toBeNull();
    expect(leavingLine(event, null, NOW)).toBeNull();
    expect(leavingLine(event, mine({ status: 'going' }), NOW)).toContain(DECIDED);
  });
});

describe('the price in the box', () => {
  it('is what this person would pay: no second fee for someone rejoining', () => {
    const on = paid({ status: 'confirmed' });
    expect(priceText(on, null, NOW)).toBe('$33 all in');
    expect(priceText(on, mine({ status: 'cancelled', joinPriceCents: 3000 }), NOW)).toBe(
      '$30 all in',
    );
    expect(priceText(on, mine({ status: 'going', amountCents: 3000 }), NOW)).toBe('$30 all in');
    // Joining is over: the plan's price, not what rejoining would have cost.
    const over = paid({ status: 'completed', startsAt: '2027-05-10T13:00:00Z' });
    expect(priceText(over, mine({ joinPriceCents: 3000 }), NOW)).toBe('$33 all in');
    expect(priceText(free(), null, NOW)).toBe(t('event.free'));
  });
});

describe('someone who left an invite-only plan and needs the invite again', () => {
  const left = mine({ status: 'cancelled' });
  const viewer: Viewer = { kind: 'member', mine: left };

  it('reads nothing about their own card, the waitlist or leaving', () => {
    const plan = paid({ joinNeedsInvite: true });
    const decision = timelineSteps(plan, viewer, NOW).find((s) => s.key === 'decision')!;
    expect(decision.body).toBe(t('eventPage.decisionBodyOthers', { count: 8, amount: '$33.00' }));
    expect(promisesNoCharge(plan, left, NOW)).toBe(false);
    expect(leavingLine(plan, left, NOW)).toBeNull();
    const full = paid({
      joinNeedsInvite: true,
      status: 'confirmed',
      spots: { taken: 11, open: 0 },
    });
    expect(texts(full, left)).toEqual([t('event.happening'), t('event.fullFree')]);
  });
});

// The page after joining: the same ski day once one more person is in.
const going = { role: 'participant', participationStatus: 'going' } as const;
const joined = (over: Over = {}) => paid({ spots: { taken: 7, open: 4 }, viewer: going, ...over });
const joinedFree = (over: Over = {}) => joined({ price: null, ...over });
const held = (m: Partial<PagePayment> = {}) =>
  mine({ status: 'going', paymentState: 'held', amountCents: 3300, ...m });

describe('confirmsJoin', () => {
  it('is true for someone going, free or with their card settled or being checked', () => {
    expect(confirmsJoin(joinedFree(), null, NOW)).toBe(true);
    for (const paymentState of ['committed', 'hold_pending', 'held', 'captured'] as const) {
      expect(confirmsJoin(joined(), held({ paymentState }), NOW), paymentState).toBe(true);
    }
    expect(confirmsJoin(joined(), held({ paymentChecking: true }), NOW)).toBe(true);
  });

  it.each([
    ['not in it', joinedFree({ viewer: { role: 'none', participationStatus: null } }), null],
    ['asked to join', joinedFree({ viewer: { ...going, participationStatus: 'requested' } }), null],
    ['left', joinedFree({ viewer: { ...going, participationStatus: 'cancelled' } }), null],
    ['hosting', joinedFree({ viewer: { role: 'host', participationStatus: null } }), null],
    ['on the waitlist', joined(), held({ status: 'waitlisted' })],
    ['a bank check to finish', joined(), held({ action: { paymentId: 'p', clientSecret: 's' } })],
    ['a card that failed', joined(), held({ paymentState: 'hold_failed' })],
    ['payments unreadable', joined(), null],
    ['called off', joinedFree({ status: 'cancelled_by_host' }), null],
    ['not happening', joined({ status: 'not_happening' }), held()],
    ['over', joinedFree({ endsAt: NOW.toISOString() }), null],
  ])('sends the person to the event page: %s', (_, event, m) => {
    expect(confirmsJoin(event, m, NOW)).toBe(false);
  });
});

describe('what it says about money', () => {
  const amount = '$33.00';
  it.each([
    ['held', {}, joined(), t('pay.state_held', { amount })],
    ['saved card', { paymentState: 'committed' }, joined(), t('pay.state_committed')],
    ['hold on its way', { paymentState: 'hold_pending' }, joined(), t('pay.state_hold_pending')],
    [
      'charge on its way',
      { paymentState: 'held' },
      joined({ status: 'confirmed' }),
      t('pay.state_charge_pending'),
    ],
    [
      'charged',
      { paymentState: 'captured' },
      joined({ status: 'confirmed' }),
      t('pay.state_captured', { amount }),
    ],
    [
      'being checked',
      { paymentState: 'hold_pending', paymentChecking: true },
      joined(),
      t('pay.checking'),
    ],
    [
      'held, an earlier payment being checked',
      { paymentState: 'held', paymentChecking: true },
      joined(),
      t('pay.state_held_checking', { amount }),
    ],
  ] as const)('%s', (_, m, event, words) => {
    expect(moneyLine(event, held(m as Partial<PagePayment>))).toBe(words);
  });

  it('gives the time leaving is free until, then the refund policy, and nothing while checking', () => {
    expect(leaveCost(joined(), held(), NOW)).toBe('Free until Thu, 7:00 p.m.');
    expect(leaveCost(joined({ status: 'confirmed' }), held(), NOW)).toContain(t('pay.policy_half'));
    expect(leaveCost(joined(), held({ paymentChecking: true }), NOW)).toBeNull();
    expect(leaveCost(joinedFree(), null, NOW)).toBeNull();
  });
});
