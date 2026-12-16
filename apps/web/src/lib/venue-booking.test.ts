import { t } from '@outpost/i18n';
import { describe, expect, it } from 'vitest';
import {
  declineReasonLine,
  groupSize,
  showPaidWarning,
  venueBookingLine,
  venueSection,
  withdrawTellsVenue,
  type Line,
  type VenueBooking,
} from './venue-booking';

const TZ = 'America/Edmonton';

const booking = (over: Partial<VenueBooking> = {}): VenueBooking => ({
  id: 'b1',
  status: 'requested',
  endedReason: null,
  venueName: "Vern's Hall",
  askedAt: '2027-01-14T18:00:00.000Z',
  sentAt: null,
  sendFailed: false,
  respondBy: '2027-01-16T01:00:00.000Z',
  answeredAt: null,
  declineReason: null,
  venueNote: null,
  partyMin: 9,
  partyMax: 13,
  startsAt: '2027-01-17T01:30:00.000Z',
  revision: 1,
  venueCanBeEmailed: true,
  ...over,
});

const say = (l: Line) => t(l.key, l.vars);
const line = (over: Partial<VenueBooking>) => venueBookingLine(booking(over), TZ).key;

describe('venueBookingLine', () => {
  it('says a request is waiting to go out until the API reports it sent', () => {
    expect(line({})).toBe('venueBooking.notSent');
    expect(line({ sendFailed: true })).toBe('venueBooking.sendFailed');
    const sent = venueBookingLine(booking({ sentAt: '2027-01-14T18:05:00.000Z' }), TZ);
    expect(sent.key).toBe('venueBooking.sent');
    expect(sent.vars?.sent).toBeTruthy();
    expect(sent.vars?.by).toBeTruthy();
  });

  it('only says yes or confirmed for the states that mean it', () => {
    expect(line({ status: 'held', answeredAt: '2027-01-15T00:00:00.000Z' })).toBe(
      'venueBooking.held',
    );
    expect(line({ status: 'confirmed', answeredAt: '2027-01-15T00:00:00.000Z' })).toBe(
      'venueBooking.confirmed',
    );
    expect(line({ status: 'confirmed' })).toBe('venueBooking.confirmedNoDate');
  });

  it('has a line for every ending', () => {
    expect(line({ status: 'declined' })).toBe('venueBooking.declined');
    expect(line({ status: 'expired', endedReason: 'no_answer' })).toBe('venueBooking.expired');
    expect(line({ status: 'expired', endedReason: 'not_sent' })).toBe('venueBooking.notReached');
    expect(line({ status: 'cancelled_by_venue' })).toBe('venueBooking.withdrawnByVenue');
    expect(line({ status: 'cancelled', endedReason: 'host_withdrew' })).toBe(
      'venueBooking.hostWithdrew',
    );
    expect(line({ status: 'cancelled', endedReason: 'not_asked' })).toBe('venueBooking.notAsked');
    expect(line({ status: 'cancelled', endedReason: 'date_moved' })).toBe('venueBooking.dateMoved');
    expect(line({ status: 'cancelled', endedReason: 'changed_too_late' })).toBe(
      'venueBooking.changedTooLate',
    );
    for (const reason of ['not_happening', 'place_changed', 'wrong_contact', 'vendor_suspended']) {
      expect(line({ status: 'cancelled', endedReason: reason })).toBe('venueBooking.closed');
    }
  });

  it('gives the reason for a no only when it has its own line', () => {
    expect(declineReasonLine(booking({ status: 'declined', declineReason: 'too_big' }))?.key).toBe(
      'venueBooking.reason.too_big',
    );
    expect(declineReasonLine(booking({ status: 'declined', declineReason: 'other' }))).toBeNull();
    expect(declineReasonLine(booking({ status: 'held', declineReason: 'closed' }))).toBeNull();
  });
});

describe('groupSize', () => {
  it('reads as one size or a range', () => {
    expect(say(groupSize(9, 13))).toBe('9 to 13 people');
    expect(say(groupSize(8, 8))).toBe('8 people');
  });
});

describe('venueSection', () => {
  const vb = (
    over: Partial<{ canAsk: boolean; cannotAskReason: string | null; latest: VenueBooking | null }>,
  ) => ({
    canAsk: false,
    cannotAskReason: null,
    latest: null,
    ...over,
  });

  it('shows nothing without a venue to ask', () => {
    expect(venueSection(null, null, true).kind).toBe('hidden');
    expect(venueSection(undefined, "Vern's Hall", true).kind).toBe('hidden');
  });

  it('shows nothing with the setting off and nothing asked: no hint of the feature', () => {
    expect(
      venueSection(vb({ cannotAskReason: 'venue_requests_off' }), "Vern's Hall", true).kind,
    ).toBe('hidden');
  });

  it('keeps a request made before the setting went off, and lets the host withdraw it', () => {
    const mode = venueSection(
      vb({ cannotAskReason: 'venue_requests_off', latest: booking() }),
      "Vern's Hall",
      true,
    );
    expect(mode).toMatchObject({ kind: 'shown', canAsk: false, canWithdraw: true, reason: null });
  });

  it('hides reasons that have no line of their own', () => {
    for (const reason of ['venue_not_available', 'event_not_open', 'event_started']) {
      expect(venueSection(vb({ cannotAskReason: reason }), "Vern's Hall", true).kind).toBe(
        'hidden',
      );
    }
  });

  it('says when it is too late to ask', () => {
    const mode = venueSection(vb({ cannotAskReason: 'too_late_to_ask' }), "Vern's Hall", true);
    expect(mode.kind === 'shown' && mode.reason && say(mode.reason)).toBe(
      "It's too late to ask Vern's Hall through Outpost. Call them instead.",
    );
  });

  it('offers the ask form only when the API allows it', () => {
    expect(venueSection(vb({ canAsk: true }), "Vern's Hall", true)).toMatchObject({
      kind: 'shown',
      canAsk: true,
      canWithdraw: false,
    });
  });

  it('lets a co-host see the status but not ask or withdraw, whatever the reason says', () => {
    // With the setting off the API reports venue_requests_off before only_host_asks_venue,
    // so who the viewer is decides, not the reason.
    for (const cannotAskReason of ['only_host_asks_venue', 'venue_requests_off', null]) {
      const mode = venueSection(
        vb({ cannotAskReason, canAsk: true, latest: booking({ status: 'held' }) }),
        "Vern's Hall",
        false,
      );
      expect(mode).toMatchObject({ kind: 'shown', canAsk: false, canWithdraw: false });
      expect(mode.kind === 'shown' && mode.reason?.key).toBe('venueBooking.onlyHost');
    }
    expect(venueSection(vb({ canAsk: true }), "Vern's Hall", false).kind).toBe('hidden');
  });

  it('offers withdraw only for an active request', () => {
    for (const status of ['declined', 'expired', 'cancelled', 'cancelled_by_venue'] as const) {
      const mode = venueSection(vb({ latest: booking({ status }) }), "Vern's Hall", true);
      expect(mode.kind === 'shown' && mode.canWithdraw).toBe(false);
    }
  });

  it('offers no withdraw once the event has started: the booking happened', () => {
    const confirmed = vb({ latest: booking({ status: 'confirmed' }) });
    const before = venueSection(confirmed, "Vern's Hall", true, new Date('2027-01-17T01:29:00Z'));
    const after = venueSection(confirmed, "Vern's Hall", true, new Date('2027-01-17T01:30:00Z'));
    expect(before.kind === 'shown' && before.canWithdraw).toBe(true);
    expect(after.kind === 'shown' && after.canWithdraw).toBe(false);
  });
});

describe('withdraw and paid lines', () => {
  it('promises an email to the venue only if one was sent and they can get one', () => {
    expect(withdrawTellsVenue(booking({ sentAt: '2027-01-14T18:05:00.000Z' }))).toBe(true);
    expect(withdrawTellsVenue(booking())).toBe(false);
    expect(
      withdrawTellsVenue(booking({ sentAt: '2027-01-14T18:05:00.000Z', venueCanBeEmailed: false })),
    ).toBe(false);
  });

  it('warns a paid host until the venue has confirmed', () => {
    expect(showPaidWarning(null, true)).toBe(true);
    expect(showPaidWarning(booking({ status: 'held' }), true)).toBe(true);
    expect(showPaidWarning(booking({ status: 'confirmed' }), true)).toBe(false);
    expect(showPaidWarning(booking(), false)).toBe(false);
  });
});
