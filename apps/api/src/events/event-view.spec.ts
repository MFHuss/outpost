import { PAYMENT_STATES } from './dto.js';
import {
  afterEventPayment,
  arrivalNoteAfterEdit,
  canSeeArrivalNote,
  canSeeExactPlace,
  countsAsThere,
  countsAsThereWhere,
  holdsOffer,
  openSpots,
  stricterVisibility,
  viewerFor,
  wasThere,
} from './event-view.js';
import { goingMore } from './event-views.js';

// ADR 0062: the arrival note follows the exact place, for every kind of viewer.
describe('canSeeExactPlace and canSeeArrivalNote', () => {
  const event = {
    hostUserId: 'host',
    cohosts: [{ userId: 'cohost' }],
    status: 'open',
    endsAt: new Date(Date.now() + 3600_000),
    allInPriceCents: 0,
  };
  const viewer = (userId: string | undefined, status?: string) =>
    viewerFor(event, userId, status ? { status, paymentState: null } : null);
  const outside = [
    viewer(undefined),
    ...[undefined, 'requested', 'waitlisted', 'declined', 'cancelled'].map((s) => viewer('p', s)),
  ];
  const inside = [viewer('host'), viewer('cohost'), viewer('p', 'going'), viewer('p', 'attended')];

  it('a private place, or a venue shown after approval: hosts and people going only', () => {
    for (const place of [
      { venueId: null, privatePlace: {}, locationReveal: 'after_approval' },
      // A private place never opens up, whatever the reveal says.
      { venueId: null, privatePlace: {}, locationReveal: 'public' },
      { venueId: 'v', privatePlace: null, locationReveal: 'after_approval' },
    ]) {
      for (const v of inside) {
        expect(canSeeExactPlace(place, v)).toBe(true);
        expect(canSeeArrivalNote(place, v)).toBe(true);
      }
      for (const v of outside) {
        expect(canSeeExactPlace(place, v)).toBe(false);
        expect(canSeeArrivalNote(place, v)).toBe(false);
      }
    }
  });

  it('a venue shown publicly: everyone', () => {
    const place = { venueId: 'v', privatePlace: null, locationReveal: 'public' };
    for (const v of [...inside, ...outside]) expect(canSeeArrivalNote(place, v)).toBe(true);
  });

  it('once a private place is gone, the hosts only', () => {
    const place = { venueId: null, privatePlace: null, locationReveal: 'after_approval' };
    expect(canSeeArrivalNote(place, viewer('host'))).toBe(true);
    for (const v of [...inside, ...outside].filter((x) => x.role !== 'host')) {
      expect(canSeeArrivalNote(place, v)).toBe(false);
    }
  });
});

describe('arrivalNoteAfterEdit', () => {
  const home = { venueId: null, locationReveal: 'after_approval' };
  const hidden = { venueId: 'v', locationReveal: 'after_approval' };
  const shown = { venueId: 'v', locationReveal: 'public' };
  const after = (locationReveal: string, newAddress = false) => ({ locationReveal, newAddress });
  it('clears a note left out of an edit that replaces a private place or opens a hidden one', () => {
    expect(arrivalNoteAfterEdit(home, { venueId: 'v' }, after('public'))).toBeNull();
    expect(arrivalNoteAfterEdit(home, { venueId: 'v' }, after('after_approval'))).toBeNull();
    expect(arrivalNoteAfterEdit(home, {}, after('after_approval', true))).toBeNull();
    expect(arrivalNoteAfterEdit(hidden, {}, after('public'))).toBeNull();
  });
  it('otherwise leaves it alone, and always takes what was sent', () => {
    const same = after('after_approval');
    expect(arrivalNoteAfterEdit(home, {}, same)).toBeUndefined();
    expect(arrivalNoteAfterEdit(hidden, { venueId: 'w' }, same)).toBeUndefined();
    expect(arrivalNoteAfterEdit(shown, { venueId: 'w' }, after('public'))).toBeUndefined();
    expect(arrivalNoteAfterEdit(home, { arrivalNote: 'New', venueId: 'v' }, after('public'))).toBe(
      'New',
    );
    expect(arrivalNoteAfterEdit(shown, { arrivalNote: null }, after('public'))).toBeNull();
  });
});

describe('goingMore (G019: a long going list says "N more", not "going quietly")', () => {
  it('is 0 when the list is not cut short, so the rest really are quiet', () => {
    expect(goingMore(12, 9)).toBe(0);
    expect(goingMore(40, 30)).toBe(0);
  });

  it('counts everyone past the 30 named, quiet or not, as one number', () => {
    expect(goingMore(45, 45)).toBe(15);
    // 10 quiet among 45: still 15, so the field reveals nothing about who is quiet.
    expect(goingMore(45, 35)).toBe(15);
  });
});

describe('holdsOffer (one rule for the card, the page and the join)', () => {
  const past = new Date(Date.now() - 60_000);
  const future = new Date(Date.now() + 60_000);
  it('counts an offer that ran out but has not been ended', () => {
    expect(holdsOffer({ status: 'waitlisted', offerExpiresAt: past })).toBe(true);
    expect(holdsOffer({ status: 'waitlisted', offerExpiresAt: future })).toBe(true);
  });
  it('counts nothing without an offer, or once it is ended', () => {
    expect(holdsOffer({ status: 'waitlisted', offerExpiresAt: null })).toBe(false);
    expect(holdsOffer({ status: 'cancelled', offerExpiresAt: past })).toBe(false);
    expect(holdsOffer({ status: 'going', offerExpiresAt: null })).toBe(false);
    expect(holdsOffer(null)).toBe(false);
  });
});

// The host's manage screen after a paid event: each person who held a spot at
// the end lands in exactly one list, and "didn't pay" never holds a payment
// that went through or can still go through.
describe('afterEventPayment', () => {
  it.each([
    ['captured', 'paid'],
    ['held', 'pending'],
    ['hold_pending', 'pending'],
    ['committed', 'unpaid'],
    ['hold_failed', 'unpaid'],
    ['capture_failed', 'unpaid'],
    ['released', 'unpaid'],
    ['refund_pending', 'refunded'],
    ['partially_refunded', 'refunded'],
    ['refunded', 'refunded'],
  ] as const)('%s goes to %s', (state, group) => {
    expect(afterEventPayment(state)).toBe(group);
  });

  it('covers every payment state', () => {
    expect(PAYMENT_STATES).toHaveLength(10);
    for (const s of PAYMENT_STATES) expect(afterEventPayment(s)).toBeDefined();
  });

  it('never calls a refunded or still-open payment unpaid', () => {
    for (const s of ['held', 'hold_pending', 'refund_pending', 'partially_refunded', 'refunded']) {
      expect(afterEventPayment(s as (typeof PAYMENT_STATES)[number])).not.toBe('unpaid');
    }
  });

  it('a payment still being checked is open, not unpaid; a settled one keeps its place', () => {
    for (const s of ['committed', 'hold_failed', 'capture_failed', 'released'] as const) {
      expect(afterEventPayment(s, true)).toBe('pending');
    }
    expect(afterEventPayment('captured', true)).toBe('paid');
    expect(afterEventPayment('refunded', true)).toBe('refunded');
  });

  it('keeps a row with no payment among the attendees, with nothing to show', () => {
    expect(afterEventPayment(null)).toBe('paid');
  });
});

// OQ-21: on a paid event a person counts as having gone only once their payment
// is captured. Every status and payment state, free and paid, before and after
// the end, and once the completion job has run.
describe('wasThere and countsAsThere', () => {
  const now = new Date('2026-12-16T20:00:00Z');
  const STATUSES = [
    'requested',
    'approved',
    'declined',
    'waitlisted',
    'going',
    'attended',
    'cancelled',
    'no_show',
  ];
  const PAYMENT_STATES = [
    null,
    'committed',
    'hold_pending',
    'held',
    'hold_failed',
    'captured',
    'capture_failed',
    'released',
    'refund_pending',
    'refunded',
    'partially_refunded',
  ];
  const EVENTS = {
    before: { status: 'confirmed', endsAt: new Date(now.getTime() + 3600_000) },
    endedNotCompleted: { status: 'confirmed', endsAt: new Date(now.getTime() - 60_000) },
    completed: { status: 'completed', endsAt: new Date(now.getTime() - 3600_000) },
    paidOut: { status: 'paid_out', endsAt: new Date(now.getTime() - 3600_000) },
    calledOff: { status: 'cancelled_by_host', endsAt: new Date(now.getTime() - 3600_000) },
  };

  const cases = Object.entries(EVENTS).flatMap(([when, base]) =>
    [0, 1650].flatMap((allInPriceCents) =>
      STATUSES.flatMap((status) =>
        PAYMENT_STATES.map((paymentState) => ({
          when,
          event: { ...base, allInPriceCents },
          row: { status, paymentState },
        })),
      ),
    ),
  );

  it.each(cases)('$when, $event.allInPriceCents cents, $row.status, $row.paymentState', (c) => {
    const ended = ['endedNotCompleted', 'completed', 'paidOut'].includes(c.when);
    const paid = c.event.allInPriceCents > 0;
    const { status, paymentState } = c.row;
    const inList = status === 'going' || status === 'attended';

    const strict = paid
      ? ended && inList && paymentState === 'captured'
      : ended && status === 'attended';
    expect(wasThere(c.event, c.row, now)).toBe(strict);

    const lenient = inList && (!(paid && ended) || paymentState === 'captured');
    expect(countsAsThere(c.event, c.row, now)).toBe(lenient);

    // The query filter says the same as the predicate.
    const where = countsAsThereWhere(c.event, now);
    const matches =
      where.status.in.includes(status as 'going' | 'attended') &&
      (!('paymentState' in where) || where.paymentState === paymentState);
    expect(matches).toBe(lenient);
  });

  it('nobody without a row was there', () => {
    expect(wasThere(EVENTS.completed as never, null, now)).toBe(false);
    expect(countsAsThere({ ...EVENTS.completed, allInPriceCents: 0 }, undefined, now)).toBe(false);
  });

  it('a refund after the event ends being there, on a paid event', () => {
    const event = { ...EVENTS.completed, allInPriceCents: 1650 };
    const refunded = { status: 'attended', paymentState: 'refunded' };
    expect(wasThere(event, refunded, now)).toBe(false);
    expect(countsAsThere(event, refunded, now)).toBe(false);
    // Free events have no payment, so nothing changes for them.
    const free = { ...EVENTS.completed, allInPriceCents: 0 };
    expect(wasThere(free, { status: 'attended', paymentState: null }, now)).toBe(true);
  });

  it('viewerFor carries wasThere, and hosts go by their role', () => {
    const event = {
      ...EVENTS.completed,
      allInPriceCents: 1650,
      hostUserId: 'host',
      cohosts: [{ userId: 'cohost' }],
    };
    const paid = { status: 'attended', paymentState: 'captured' };
    const unpaid = { status: 'going', paymentState: 'capture_failed' };
    expect(viewerFor(event, 'guest', paid, now)).toEqual({
      role: 'participant',
      participationStatus: 'attended',
      wasThere: true,
      primaryHost: false,
      paymentState: 'captured',
    });
    expect(viewerFor(event, 'guest', unpaid, now)).toEqual({
      role: 'participant',
      participationStatus: 'going',
      wasThere: false,
      primaryHost: false,
      paymentState: 'capture_failed',
    });
    expect(viewerFor(event, 'cohost', paid, now).wasThere).toBe(false);
    expect(viewerFor(event, 'host', paid, now).role).toBe('host');
    // A bare status (the notifier) never claims a paid spot was there.
    expect(viewerFor(event, 'guest', 'attended', now).wasThere).toBe(false);
  });

  it('marks only the event host as primary, and gives hosts no payment state', () => {
    const event = {
      ...EVENTS.completed,
      allInPriceCents: 1650,
      hostUserId: 'host',
      cohosts: [{ userId: 'cohost' }],
    };
    const own = { status: 'going', paymentState: 'held' };
    expect(viewerFor(event, 'host', own, now)).toMatchObject({
      primaryHost: true,
      paymentState: null,
    });
    expect(viewerFor(event, 'cohost', own, now)).toMatchObject({
      role: 'host',
      primaryHost: false,
      paymentState: null,
    });
    expect(viewerFor(event, undefined, null, now)).toMatchObject({
      primaryHost: false,
      paymentState: null,
    });
    // A free event has no payment state to show, whatever the row says.
    expect(viewerFor({ ...event, allInPriceCents: 0 }, 'guest', own, now).paymentState).toBe(null);
    // A row the viewer cannot see (approved, no_show) shows no state either.
    expect(
      viewerFor(event, 'guest', { status: 'no_show', paymentState: 'captured' }, now),
    ).toMatchObject({ role: 'none', paymentState: null });
  });
});

describe('openSpots', () => {
  it('counts offers held for other people as taken', () => {
    expect(openSpots(6, 8, 0)).toBe(2);
    expect(openSpots(6, 8, 1)).toBe(1);
    expect(openSpots(6, 8, 2)).toBe(0);
  });

  it('never goes below zero', () => {
    expect(openSpots(8, 8, 1)).toBe(0);
    expect(openSpots(9, 8, 0)).toBe(0);
  });
});

describe('stricterVisibility', () => {
  it('takes the new value for a first join', () => {
    expect(stricterVisibility(undefined, 'friends')).toBe('friends');
    expect(stricterVisibility(null, 'quiet')).toBe('quiet');
  });

  it('applies a new quiet rule to someone coming back', () => {
    expect(stricterVisibility('friends', 'quiet')).toBe('quiet');
    expect(stricterVisibility('public', 'quiet')).toBe('quiet');
  });

  it('keeps a quiet choice made for this event', () => {
    expect(stricterVisibility('quiet', 'friends')).toBe('quiet');
    expect(stricterVisibility('quiet', 'public')).toBe('quiet');
  });

  it('never makes anyone more visible than either value', () => {
    expect(stricterVisibility('friends', 'public')).toBe('friends');
    expect(stricterVisibility('public', 'friends')).toBe('friends');
    expect(stricterVisibility('public', 'public')).toBe('public');
  });
});
