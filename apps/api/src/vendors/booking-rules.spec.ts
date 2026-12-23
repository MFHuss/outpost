import {
  answerBy,
  answerOutcome,
  changeEffect,
  cohostEndedReason,
  HOUR,
  hostEndedReason,
  isPast,
  linkEnding,
  movedToAnotherDate,
  linkState,
  MAX_ANSWER_MS,
  MINUTE,
  nudgeAt,
  partySize,
  reaskPlan,
  stillSendable,
  withdrawOutcome,
  type AskedValues,
  type BookingStatus,
  type EventNow,
} from './booking-rules.js';

const at = (iso: string) => new Date(iso);
const now = at('2027-01-10T12:00:00Z');
const plus = (ms: number, from = now) => new Date(from.getTime() + ms);

describe('answerBy', () => {
  it('closes 6 hours before go/no-go for a paid event', () => {
    const goNoGo = plus(48 * HOUR);
    expect(answerBy(now, plus(96 * HOUR), goNoGo)).toEqual(plus(42 * HOUR));
  });

  it('falls back to 2 hours before go/no-go when 6 leaves less than the minimum', () => {
    const goNoGo = plus(7 * HOUR);
    expect(answerBy(now, plus(30 * HOUR), goNoGo)).toEqual(plus(5 * HOUR));
  });

  it('closes 3 hours before a free event starts', () => {
    expect(answerBy(now, plus(10 * HOUR), null)).toEqual(plus(7 * HOUR));
  });

  it('never gives more than 72 hours', () => {
    expect(answerBy(now, plus(30 * 24 * HOUR), null)).toEqual(plus(MAX_ANSWER_MS));
    expect(answerBy(now, plus(30 * 24 * HOUR), plus(20 * 24 * HOUR))).toEqual(plus(72 * HOUR));
  });

  it('is exactly 2 hours at the edge, and too late 1 ms before it', () => {
    expect(answerBy(now, plus(5 * HOUR), null)).toEqual(plus(2 * HOUR));
    expect(answerBy(now, plus(5 * HOUR - 1), null)).toBeNull();
    expect(answerBy(now, plus(30 * HOUR), plus(4 * HOUR - 1))).toBeNull();
  });
});

describe('partySize', () => {
  it('counts the host and every co-host, at both ends', () => {
    expect(partySize({ minSpots: 8, maxSpots: 12 }, 0)).toEqual({
      hosts: 1,
      partyMin: 9,
      partyMax: 13,
    });
    expect(partySize({ minSpots: 8, maxSpots: 12 }, 2)).toEqual({
      hosts: 3,
      partyMin: 11,
      partyMax: 15,
    });
  });
});

describe('answerOutcome', () => {
  const booking = (status: BookingStatus, respondBy = plus(HOUR)) => ({ status, respondBy });

  it('yes holds a paid open event and confirms anything else', () => {
    expect(answerOutcome(booking('requested'), 'yes', true, now)).toEqual({
      kind: 'move',
      to: 'held',
    });
    expect(answerOutcome(booking('requested'), 'yes', false, now)).toEqual({
      kind: 'move',
      to: 'confirmed',
    });
    expect(answerOutcome(booking('requested'), 'no', true, now)).toEqual({
      kind: 'move',
      to: 'declined',
    });
  });

  it('the same answer twice changes nothing; the opposite is refused', () => {
    for (const s of ['held', 'confirmed'] as const) {
      expect(answerOutcome(booking(s), 'yes', false, now)).toEqual({ kind: 'same' });
      expect(answerOutcome(booking(s), 'no', false, now)).toEqual({
        kind: 'refuse',
        code: 'already_answered',
      });
    }
    expect(answerOutcome(booking('declined'), 'no', false, now)).toEqual({ kind: 'same' });
    expect(answerOutcome(booking('declined'), 'yes', false, now)).toEqual({
      kind: 'refuse',
      code: 'already_answered',
    });
  });

  it('refuses once the deadline is reached, and on a closed booking', () => {
    expect(answerOutcome(booking('requested', now), 'yes', false, now)).toEqual({
      kind: 'refuse',
      code: 'answer_too_late',
    });
    for (const s of ['expired', 'cancelled', 'cancelled_by_venue'] as const) {
      expect(answerOutcome(booking(s), 'yes', false, now)).toEqual({
        kind: 'refuse',
        code: 'request_closed',
      });
    }
  });
});

describe('withdrawOutcome', () => {
  it('moves an agreed booking before the start only', () => {
    expect(withdrawOutcome({ status: 'held', startsAt: plus(HOUR) }, now)).toEqual({
      kind: 'move',
    });
    expect(withdrawOutcome({ status: 'confirmed', startsAt: now }, now)).toEqual({
      kind: 'refuse',
      code: 'event_started',
    });
    expect(withdrawOutcome({ status: 'requested', startsAt: plus(HOUR) }, now)).toEqual({
      kind: 'refuse',
      code: 'request_closed',
    });
    expect(withdrawOutcome({ status: 'cancelled_by_venue', startsAt: plus(HOUR) }, now)).toEqual({
      kind: 'same',
    });
  });
});

describe('linkEnding (the venue page)', () => {
  const b = (
    status: BookingStatus,
    endedReason: string | null = null,
    flaggedAt: Date | null = null,
  ) => ({
    status,
    endedReason,
    flaggedAt,
  });

  it('tells a no apart from a flag that declined the request', () => {
    expect(linkEnding('declined', b('declined'))).toBe('said_no');
    expect(linkEnding('declined', b('declined', 'venue_flagged', now))).toBe('flagged');
    // "Stop emails" closes requests at the address nobody opened: not "you told us".
    expect(linkEnding('declined', b('declined', 'venue_stopped_emails'))).toBe('emails_stopped');
    expect(linkEnding('closed', b('cancelled', 'wrong_contact', now))).toBe('flagged');
  });

  it("says nothing about the host's account or what staff did", () => {
    for (const reason of [
      'host_withdrew',
      'host_cancelled',
      'removed_by_staff',
      'host_suspended',
      'account_deleted',
      'vendor_suspended',
      'wrong_contact',
    ]) {
      expect(linkEnding('closed', b('cancelled', reason))).toBe('called_off');
    }
  });

  it('covers the rest, and has nothing while a request is going or for an older link', () => {
    expect(linkEnding('withdrawn', b('cancelled_by_venue'))).toBe('withdrew');
    expect(linkEnding('expired', b('expired', 'no_answer'))).toBe('no_answer');
    expect(linkEnding('open', b('requested'))).toBeNull();
    expect(linkEnding('accepted', b('held'))).toBeNull();
    expect(linkEnding('changed', b('declined'))).toBeNull();
  });

  it('never shows the host that the venue flagged them', () => {
    expect(hostEndedReason(b('declined', 'venue_flagged'))).toBeNull();
    expect(hostEndedReason(b('declined', 'venue_stopped_emails'))).toBeNull();
    expect(hostEndedReason(b('cancelled', 'host_withdrew'))).toBe('host_withdrew');
  });

  it('keeps what happened to the host’s account or event from a co-host (F012)', () => {
    for (const reason of ['host_suspended', 'removed_by_staff', 'account_deleted']) {
      expect(cohostEndedReason(b('cancelled', reason))).toBeNull();
      expect(hostEndedReason(b('cancelled', reason))).toBe(reason);
    }
    expect(cohostEndedReason(b('declined', 'venue_flagged'))).toBeNull();
    expect(cohostEndedReason(b('cancelled', 'host_withdrew'))).toBe('host_withdrew');
  });
});

describe('movedToAnotherDate', () => {
  // 7:00 to 9:30 p.m. in Calgary on 2027-01-16.
  const booking = { startsAt: at('2027-01-17T02:00:00Z'), endsAt: at('2027-01-17T04:30:00Z') };
  const to = (iso: string) => ({ startsAt: at(iso), timezone: 'America/Edmonton' });
  it('a move a little later the same evening keeps the date', () => {
    expect(movedToAnotherDate(booking, to('2027-01-17T02:30:00Z'))).toBe(false);
  });
  it('a delay past midnight inside the agreed time keeps the date', () => {
    // 11:30 p.m. to 2:00 a.m. in Calgary, delayed at 11:40 p.m. to 12:05 a.m.
    const late = { startsAt: at('2027-01-17T06:30:00Z'), endsAt: at('2027-01-17T09:00:00Z') };
    expect(movedToAnotherDate(late, to('2027-01-17T07:05:00Z'))).toBe(false);
  });
  it('a start at or after the agreed end is another date', () => {
    expect(movedToAnotherDate(booking, to('2027-01-17T04:30:00Z'))).toBe(true);
    expect(movedToAnotherDate(booking, to('2027-01-17T03:00:00Z'))).toBe(false);
    expect(movedToAnotherDate(booking, to('2027-01-18T02:00:00Z'))).toBe(true);
  });
});

describe('isPast', () => {
  it('a booking is in the past from the moment its event starts', () => {
    expect(isPast({ startsAt: plus(MINUTE) }, now)).toBe(false);
    expect(isPast({ startsAt: now }, now)).toBe(true);
  });
});

describe('linkState', () => {
  const b = (status: BookingStatus, over: Partial<Parameters<typeof linkState>[1]> = {}) => ({
    status,
    revision: 1,
    respondBy: plus(HOUR),
    startsAt: plus(5 * HOUR),
    endedReason: null,
    ...over,
  });
  const answer = { revision: 1, purpose: 'answer' as const, revokedAt: null };
  const withdraw = { revision: 1, purpose: 'withdraw' as const, revokedAt: null };

  it('maps each booking state for an answer link', () => {
    expect(linkState(answer, b('requested'), now)).toBe('open');
    expect(linkState(answer, b('requested', { respondBy: now }), now)).toBe('expired');
    expect(linkState(answer, b('held'), now)).toBe('accepted');
    expect(linkState(answer, b('confirmed'), now)).toBe('accepted');
    expect(linkState(answer, b('declined'), now)).toBe('declined');
    expect(linkState(answer, b('expired'), now)).toBe('expired');
    expect(linkState(answer, b('cancelled_by_venue'), now)).toBe('withdrawn');
    expect(linkState(answer, b('cancelled', { endedReason: 'host_cancelled' }), now)).toBe(
      'closed',
    );
    expect(linkState(answer, b('cancelled', { endedReason: 'changed_too_late' }), now)).toBe(
      'changed',
    );
  });

  it('shows changed for an older revision, whatever the state', () => {
    expect(linkState(answer, b('requested', { revision: 2 }), now)).toBe('changed');
    expect(linkState(answer, b('confirmed', { revision: 2 }), now)).toBe('changed');
  });

  it('a withdraw link works only while the agreement stands and the event has not started', () => {
    expect(linkState(withdraw, b('held'), now)).toBe('withdrawable');
    expect(linkState(withdraw, b('confirmed', { startsAt: now }), now)).toBe('closed');
    expect(linkState(withdraw, b('cancelled_by_venue'), now)).toBe('withdrawn');
    expect(linkState(withdraw, b('requested'), now)).toBe('closed');
  });

  it('a withdraw link revoked under an agreed booking (contact changed) offers nothing', () => {
    const revoked = { ...withdraw, revokedAt: now };
    expect(linkState(revoked, b('confirmed'), now)).toBe('moved');
    expect(linkState(revoked, b('held'), now)).toBe('moved');
    expect(linkState(revoked, b('cancelled_by_venue'), now)).toBe('withdrawn');
  });
});

describe('changeEffect', () => {
  const asked: AskedValues = {
    eventTitle: 'Board games and chili',
    startsAt: plus(48 * HOUR),
    endsAt: plus(50 * HOUR),
    partyMin: 9,
    partyMax: 13,
    venueId: 'v1',
  };
  const event = (over: Partial<EventNow> = {}): EventNow => ({
    title: asked.eventTitle,
    startsAt: asked.startsAt,
    endsAt: asked.endsAt,
    venueId: 'v1',
    minSpots: 8,
    maxSpots: 12,
    hosts: 1,
    ...over,
  });

  it('nothing changed, or a smaller maximum: nothing', () => {
    expect(changeEffect(asked, event())).toEqual({ kind: 'none' });
    expect(changeEffect(asked, event({ maxSpots: 10 }))).toEqual({ kind: 'none' });
  });

  it('start, end or duration: ask again', () => {
    expect(changeEffect(asked, event({ startsAt: plus(49 * HOUR) })).kind).toBe('reask');
    expect(changeEffect(asked, event({ endsAt: plus(51 * HOUR) })).kind).toBe('reask');
  });

  it('a bigger group than agreed: ask again with the new size', () => {
    expect(changeEffect(asked, event({ maxSpots: 14 }))).toEqual({
      kind: 'reask',
      partyMin: 9,
      partyMax: 15,
      eventTitle: asked.eventTitle,
    });
    // A new co-host makes the group bigger too.
    expect(changeEffect(asked, event({ hosts: 2 })).kind).toBe('reask');
  });

  it('a different place ends the booking', () => {
    expect(changeEffect(asked, event({ venueId: 'v2' }))).toEqual({ kind: 'place_changed' });
    expect(changeEffect(asked, event({ venueId: null }))).toEqual({ kind: 'place_changed' });
  });

  it('a new title or minimum is updated in place', () => {
    expect(changeEffect(asked, event({ title: 'Chili night' }))).toEqual({
      kind: 'update',
      eventTitle: 'Chili night',
      partyMin: 9,
      renamed: true,
    });
    expect(changeEffect(asked, event({ minSpots: 4 }))).toEqual({
      kind: 'update',
      eventTitle: asked.eventTitle,
      partyMin: 5,
      renamed: false,
    });
  });
});

describe('reaskPlan', () => {
  const event = { startsAt: plus(48 * HOUR), goNoGoAt: null };

  it('keeps the revision when the current one never went out', () => {
    expect(reaskPlan({ revision: 2, sentAt: null }, event, true, now)?.revision).toBe(2);
    expect(reaskPlan({ revision: 2, sentAt: now }, event, true, now)?.revision).toBe(3);
  });

  it('asks 10 minutes from now with a fresh deadline', () => {
    const plan = reaskPlan({ revision: 1, sentAt: now }, event, true, now)!;
    expect(plan.askAt).toEqual(plus(10 * MINUTE));
    expect(plan.respondBy).toEqual(plus(45 * HOUR));
  });

  it('is impossible past the fourth revision, too late, or with no usable contact', () => {
    expect(reaskPlan({ revision: 4, sentAt: now }, event, true, now)).toBeNull();
    expect(reaskPlan({ revision: 4, sentAt: null }, event, true, now)).not.toBeNull();
    expect(
      reaskPlan(
        { revision: 1, sentAt: now },
        { startsAt: plus(5 * HOUR), goNoGoAt: null },
        true,
        now,
      ),
    ).toBeNull();
    expect(reaskPlan({ revision: 1, sentAt: now }, event, false, now)).toBeNull();
  });
});

describe('timing helpers', () => {
  it('nudges at the midpoint of a window of a day or more only', () => {
    expect(nudgeAt(now, plus(48 * HOUR))).toEqual(plus(24 * HOUR));
    expect(nudgeAt(now, plus(23 * HOUR))).toBeNull();
  });

  it('does not send with 30 minutes or less left', () => {
    expect(stillSendable(plus(31 * MINUTE), now)).toBe(true);
    expect(stillSendable(plus(30 * MINUTE), now)).toBe(false);
  });
});
