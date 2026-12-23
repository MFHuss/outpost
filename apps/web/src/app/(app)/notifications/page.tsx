import Link from 'next/link';
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';
import { setBlocked } from '@/app/(app)/social-actions';
import { ActionButton } from '@/components/action-button';
import { buttonStyles } from '@/components/button-styles';
import { serverApi } from '@/lib/api';
import { redirectIfSuspended } from '@/lib/suspended';
import { shortDateTime } from '@/lib/format';
import { isolate } from '@/lib/venue-link';
import { MarkAllRead } from './mark-all-read';
import { EmptyNote, PageTitle, paperStyles } from '@/components/surfaces';

export const metadata = { title: t('inbox.title') };

type Notification = Schemas['NotificationPageDto']['items'][number];

function text(n: Notification): string {
  const p = n.payload;
  const title = p.eventTitle ?? '';
  const name = p.personName ?? '';
  const community = p.communityName ?? '';
  // A removed event is named by nothing but this (ADR 0056).
  if (p.eventRemoved) return t('inbox.eventRemoved');
  switch (n.kind) {
    case 'join_request':
      return t('inbox.joinRequest', { name, title });
    case 'request_approved':
      return t('inbox.requestApproved', { title });
    case 'request_declined':
      return t('inbox.requestDeclined', { title });
    case 'event_cancelled':
      return t('inbox.eventCancelled', { title });
    case 'event_changed':
      return t('inbox.eventChanged', { title });
    case 'reminder':
      return p.when === '2h' ? t('inbox.reminder2h', { title }) : t('inbox.reminder24h', { title });
    case 'saved_you':
      return t('inbox.savedYou', { name });
    case 'new_friend':
      return t('inbox.newFriend', { name });
    case 'invited':
      return t('inbox.invited', { name, title });
    case 'community_event':
      return t('inbox.communityEvent', { community, title });
    case 'community_request':
      return t('inbox.communityRequest', { name, community });
    case 'community_approved':
      return t('inbox.communityApproved', { community });
    case 'after_event':
      return t('inbox.afterEvent', { title });
    case 'warning':
      return t('inbox.warning');
    case 'payment_hold_failed':
      return t('inbox.paymentHoldFailed', { title });
    // While the payment is being checked, nothing is said about money.
    case 'payment_spot_released':
      if (p.paymentChecking) return t('inbox.paymentSpotReleasedChecking', { title });
      return p.paymentDeclined
        ? t('inbox.paymentSpotDeclined', { title })
        : t('inbox.paymentSpotReleased', { title });
    case 'payment_happening':
      return t('inbox.paymentHappening', { title });
    case 'payment_charged':
      return t('inbox.paymentCharged', { title });
    case 'payment_not_charged':
      if (p.paymentHoldCancelled) return t('inbox.paymentHoldCancelled', { title });
      return p.paymentChecking
        ? t('inbox.paymentNotChargedChecking', { title })
        : t('inbox.paymentNotCharged', { title });
    case 'payment_refund_returned':
      return t('inbox.paymentRefundReturned', { title });
    case 'payment_not_happening':
      return p.paymentChecking
        ? t('inbox.paymentNotHappeningChecking', { title })
        : t('inbox.paymentNotHappening', { title });
    case 'payment_host_shortfall':
      return t('inbox.paymentHostShortfall', { title });
    case 'host_happening':
      return p.peopleIn
        ? t('inbox.hostHappening', { title, count: p.peopleIn })
        : t('email.hostHappening.subject', { title });
    // The host's row reads as a guest's does: it isn't happening, nobody was charged.
    case 'host_not_happening':
      return t('inbox.paymentNotHappening', { title });
    case 'payment_refunded':
      return t('inbox.paymentRefunded', { title });
    case 'waitlist_offer':
      return t('inbox.waitlistOffer', { title });
    case 'waitlist_offer_expired':
      return t('inbox.waitlistOfferExpired', { title });
    case 'venue_booking':
      // Names the venue and says what happened; the venue's name is isolated, as a
      // name saved before #103 can still hold direction marks. A row without them
      // (none are stored that way today) keeps the general line.
      return p.venueName && p.venueNotice
        ? // A notice newer than this page falls back to the general line.
          tDynamic(`venueNotice.${p.venueNotice}`, 'venueNotice.subject', {
            venue: isolate(p.venueName),
            title: isolate(title),
          })
        : t('venueNotice.subject', { title });
    case 'data_export_ready':
      return t('inbox.dataExportReady');
    case 'recap_photos':
      return t('inbox.recapPhotos', { title });
    case 'recap_removed':
      // Never says who asked (ADR 0050). A reason this page doesn't know gets the
      // general line rather than a guess.
      if (p.reason === 'host') return t('inbox.recapRemovedHost', { title });
      if (p.reason === 'person_in_photo') return t('inbox.recapRemovedPerson', { title });
      if (p.reason === 'moderator') return t('inbox.recapRemovedOutpost', { title });
      return title ? t('inbox.eventUpdate', { title }) : t('inbox.update');
    default:
      // A kind added to the API after this page was built.
      return title ? t('inbox.eventUpdate', { title }) : t('inbox.update');
  }
}

/** Null: the row opens nothing. */
function href(n: Notification): string | null {
  const p = n.payload;
  if (p.eventRemoved) return '/help/guidelines';
  switch (n.kind) {
    case 'data_export_ready':
      // The page, never the file: it needs sign-in (ADR 0051).
      return '/you/settings/your-data';
    case 'join_request':
    case 'payment_host_shortfall':
    case 'host_happening':
    case 'host_not_happening':
    case 'venue_booking':
      return `/e/${p.eventSlug}/manage`;
    case 'saved_you':
    case 'new_friend':
      return p.personUsername ? `/u/${p.personUsername}` : '/you/people';
    case 'community_request':
      return `/c/${p.communitySlug}/members`;
    case 'community_approved':
      return `/c/${p.communitySlug}`;
    case 'warning':
      return '/help/guidelines';
    case 'recap_photos':
      return p.eventSlug ? `/e/${p.eventSlug}/photos` : '/notifications';
    case 'recap_removed':
      // The uploader keeps their own photos in every state, even after losing
      // access to the event, so this goes to their list rather than the event.
      return '/you/photos';
    default:
      return p.eventSlug ? `/e/${p.eventSlug}` : '/notifications';
  }
}

/** Screen 8.2. Chronological, no badges beyond "new". */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string }>;
}) {
  const { before } = await searchParams;
  const api = await serverApi();
  const [{ data, error }, count] = await Promise.all([
    api.GET('/v1/notifications', { params: { query: before ? { before } : {} } }),
    api.GET('/v1/notifications/unread-count'),
  ]);
  redirectIfSuspended(error);
  const items = data?.items ?? [];
  // From the count, not the rows shown: unread ones can be on an older page.
  const unread = (count.data?.count ?? 0) > 0 || items.some((n) => !n.read);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <PageTitle>{t('inbox.title')}</PageTitle>
        {unread && <MarkAllRead />}
      </div>
      {items.length === 0 ? (
        <EmptyNote>{t('inbox.empty')}</EmptyNote>
      ) : (
        <ul className={paperStyles('paper', 'flex flex-col divide-y divide-border')}>
          {items.map((n) => {
            const to = href(n);
            const body = (
              <>
                <span
                  aria-hidden
                  className={`mt-2 size-2.5 shrink-0 rounded-pill ${n.read ? 'bg-transparent' : 'bg-accent'}`}
                />
                <span className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                  <span className={n.read ? 'text-text' : 'font-semibold text-text'}>
                    {/* The dot and the weight are visual only. */}
                    {!n.read && <span className="sr-only">{t('inbox.unread')} </span>}
                    {text(n)}
                  </span>
                  <span className="text-sm text-text-muted">{shortDateTime(n.createdAt)}</span>
                </span>
              </>
            );
            // The person behind a request can be blocked from here, without opening
            // their profile (D002). While a block stands the row isn't shown.
            const requester =
              (n.kind === 'join_request' || n.kind === 'community_request') &&
              !n.payload.eventRemoved
                ? n.payload.personUsername
                : undefined;
            return (
              <li key={n.id}>
                {to ? (
                  <Link
                    href={to}
                    // The ring goes inside: the rows touch each other and the card's edge.
                    className="flex items-start gap-3 rounded-lg px-4 py-4 hover:bg-surface-muted focus-visible:-outline-offset-3"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-start gap-3 px-4 py-4">{body}</div>
                )}
                {requester && (
                  <div className="ps-9.5 pe-4 pb-3">
                    <ActionButton
                      action={setBlocked}
                      args={[requester, true]}
                      tone="quiet"
                      className="self-start px-0 text-start wrap-anywhere"
                      confirm={t('people.blockConfirm', { name: n.payload.personName ?? '' })}
                      confirmLabel={t('people.block')}
                      cancelLabel={t('common.cancel')}
                      doneText={t('people.blocked', { name: n.payload.personName ?? '' })}
                    >
                      {t('people.blockPerson', { name: n.payload.personName ?? '' })}
                    </ActionButton>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data?.nextBefore && (
        <Link
          href={`/notifications?before=${encodeURIComponent(data.nextBefore)}`}
          className={buttonStyles({
            tone: 'secondary',
            className:
              'self-start focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
          })}
        >
          {t('inbox.older')}
        </Link>
      )}
    </div>
  );
}
