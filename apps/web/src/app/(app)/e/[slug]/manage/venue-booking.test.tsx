import { t } from '@outpost/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ManageVenueBooking, VenueBooking } from '@/lib/venue-booking';

vi.mock('../../venue-actions', () => ({
  venueAsk: async () => ({}),
  withdrawVenueRequest: async () => ({}),
}));

const { VenueBookingSection } = await import('./venue-booking');

const booking = (over: Partial<VenueBooking> = {}): VenueBooking => ({
  id: 'b1',
  status: 'requested',
  endedReason: null,
  venueName: "Vern's Hall",
  askedAt: '2027-01-14T18:00:00.000Z',
  sentAt: '2027-01-14T18:05:00.000Z',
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

const html = (
  venueBooking: ManageVenueBooking | null | undefined,
  paidOpen = false,
  primaryHost = true,
) =>
  renderToStaticMarkup(
    <VenueBookingSection
      eventId="e1"
      slug="board-games"
      venueBooking={venueBooking}
      venueName="Vern's Hall"
      timeZone="America/Edmonton"
      paidOpen={paidOpen}
      primaryHost={primaryHost}
    />,
  ).replace(/&#x27;/g, "'");

describe('VenueBookingSection', () => {
  it('renders nothing with the setting off and nothing asked', () => {
    expect(html({ canAsk: false, cannotAskReason: 'venue_requests_off', latest: null })).toBe('');
    expect(html(null)).toBe('');
  });

  it('offers to ask when the API allows it, and claims nothing was sent', () => {
    const page = html({ canAsk: true, cannotAskReason: null, latest: null });
    expect(page).toContain(t('venueBooking.title'));
    expect(page).toContain(t('venueBooking.canAsk', { venue: "⁨Vern's Hall⁩" }));
    expect(page).toContain(t('venueBooking.ask'));
    expect(page).not.toContain(t('venueBooking.withdraw'));
  });

  it('warns a paid host that the event can go ahead without the venue', () => {
    expect(html({ canAsk: true, cannotAskReason: null, latest: null }, true)).toContain(
      t('venueBooking.paidWarning'),
    );
  });

  it.each([
    [{}, 'venueBooking.sent'],
    [{ sentAt: null }, 'venueBooking.notSent'],
    [{ status: 'held', answeredAt: '2027-01-15T00:00:00.000Z' }, 'venueBooking.held'],
    [{ status: 'expired', endedReason: 'not_sent', sentAt: null }, 'venueBooking.notReached'],
    [{ status: 'cancelled_by_venue' }, 'venueBooking.withdrawnByVenue'],
    [{ status: 'cancelled', endedReason: 'host_withdrew' }, 'venueBooking.hostWithdrew'],
  ] as const)('shows the status the API reports (%o)', (over, key) => {
    const page = html({
      canAsk: false,
      cannotAskReason: 'venue_already_asked',
      latest: booking(over as Partial<VenueBooking>),
    });
    expect(page).toContain(t(key, { sent: '@@', by: '@@' }).split('@@')[0]!);
    expect(page).toContain('9 to 13 people, hosts included');
  });

  it('lets the host withdraw an active request, and not a finished one', () => {
    expect(
      html({ canAsk: false, cannotAskReason: 'venue_already_asked', latest: booking() }),
    ).toContain(t('venueBooking.withdraw'));
    expect(
      html({ canAsk: true, cannotAskReason: null, latest: booking({ status: 'declined' }) }),
    ).not.toContain(t('venueBooking.withdraw'));
  });

  it("shows the venue's reason and note as plain text", () => {
    const page = html({
      canAsk: false,
      cannotAskReason: 'venue_already_asked',
      latest: booking({
        status: 'declined',
        declineReason: 'fully_booked',
        venueNote: 'Try us in February at www.example.com',
      }),
    });
    expect(page).toContain(t('venueBooking.reason.fully_booked'));
    expect(page).toContain(t('venueBooking.venueNote'));
    expect(page).toContain('Try us in February at www.example.com');
    expect(page).not.toContain('<a ');
  });

  it('shows a co-host the status and who can ask, with no controls, even with the setting off', () => {
    for (const cannotAskReason of ['only_host_asks_venue', 'venue_requests_off']) {
      const page = html(
        { canAsk: false, cannotAskReason, latest: booking({ status: 'held' }) },
        false,
        false,
      );
      expect(page).toContain(t('venueBooking.onlyHost'));
      expect(page).not.toContain(t('venueBooking.withdraw'));
      expect(page).not.toContain(t('venueBooking.ask'));
    }
  });

  it('says when it is too late to ask', () => {
    expect(html({ canAsk: false, cannotAskReason: 'too_late_to_ask', latest: null })).toContain(
      t('venueBooking.tooLate', { venue: "Vern's Hall" }),
    );
  });
});
