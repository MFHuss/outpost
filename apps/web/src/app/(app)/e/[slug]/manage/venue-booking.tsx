import { t } from '@outpost/i18n';
import { SectionHeading } from '@/components/surfaces';
import {
  declineReasonLine,
  groupSize,
  showPaidWarning,
  venueBookingLine,
  venueSection,
  withdrawTellsVenue,
  type Line,
  type ManageVenueBooking,
} from '@/lib/venue-booking';
import { isolate } from '@/lib/venue-link';
import { AskVenue, VenueStatus, WithdrawVenue } from './venue-booking-controls';

const say = (line: Line) => t(line.key, line.vars);

/**
 * Screen 5.8, "The venue" (ADR 0049). Everything here comes from
 * ManageEventDto.venueBooking: nothing claims the venue was asked, answered or
 * agreed unless the API says so, and with the setting off there is nothing to see.
 */
export function VenueBookingSection({
  eventId,
  slug,
  venueBooking,
  venueName,
  timeZone,
  paidOpen,
  primaryHost,
}: {
  eventId: string;
  slug: string;
  venueBooking: ManageVenueBooking | null | undefined;
  /** The event's public place, for the line before anything was asked. */
  venueName: string | null;
  timeZone: string;
  /** A paid event that hasn't reached go/no-go: it can go ahead without the venue. */
  paidOpen: boolean;
  /** The event's own host (viewer.primaryHost); a co-host only sees the status. */
  primaryHost: boolean;
}) {
  const mode = venueSection(venueBooking, venueName, primaryHost);
  if (mode.kind === 'hidden') return null;
  const { latest, canAsk, reason, canWithdraw } = mode;
  const reasonLine = latest ? declineReasonLine(latest) : null;
  const size = latest ? groupSize(latest.partyMin, latest.partyMax) : null;

  return (
    <section
      aria-labelledby="venue-booking-title"
      className="flex flex-col gap-3 [overflow-wrap:anywhere]"
    >
      <SectionHeading id="venue-booking-title">{t('venueBooking.title')}</SectionHeading>
      {latest && (
        <div className="flex flex-col gap-2">
          <VenueStatus
            id={`${latest.id}:${latest.status}:${latest.revision}`}
            text={say(venueBookingLine(latest, timeZone))}
          />
          {reasonLine && <p className="text-text">{say(reasonLine)}</p>}
          {size && (
            <p className="text-sm text-text-muted">
              {t('venueBooking.group', { size: say(size) })}
            </p>
          )}
          {latest.venueNote && (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-text">{t('venueBooking.venueNote')}</p>
              {/* Plain text: links in it are never made clickable. */}
              <p className="text-text">
                <bdi>{latest.venueNote}</bdi>
              </p>
            </div>
          )}
        </div>
      )}
      {reason && <p className="text-text">{say(reason)}</p>}
      {showPaidWarning(latest, paidOpen) && (canAsk || latest) && (
        <p className="text-sm text-text-muted">{t('venueBooking.paidWarning')}</p>
      )}
      {canWithdraw && latest && (
        <WithdrawVenue eventId={eventId} slug={slug} tellsVenue={withdrawTellsVenue(latest)} />
      )}
      {canAsk && (
        <>
          <p className="text-text">
            {t('venueBooking.canAsk', { venue: isolate(latest?.venueName ?? venueName ?? '') })}
          </p>
          <AskVenue eventId={eventId} slug={slug} />
        </>
      )}
    </section>
  );
}
