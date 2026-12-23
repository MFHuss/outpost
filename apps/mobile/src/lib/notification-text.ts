// Inbox rows (screen 8.2) and where tapping one goes. Shared by the inbox and
// by push notification taps.
import type { Schemas } from '@outpost/api-client';
import { t, tDynamic } from '@outpost/i18n';

type Notification = Schemas['NotificationDto'];

/** Someone else's text inside one of our sentences, in a first-strong isolate. */
const isolate = (s: string) => `⁨${s}⁩`;

/** What a screen reader says for a row: the dot and the bold text are visual only. */
export function notificationLabel(n: Notification, when: string): string {
  const text = `${notificationText(n)}, ${when}`;
  return n.read ? text : `${t('inbox.unread')} ${text}`;
}

export function notificationText(n: Notification): string {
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
    case 'data_export_ready':
      return t('inbox.dataExportReady');
    // Recap photos (ADR 0050). The removal notice says who took it down by role, never by name.
    case 'recap_photos':
      return t('inbox.recapPhotos', { title });
    case 'recap_removed':
      return p.reason === 'person_in_photo'
        ? t('inbox.recapRemovedPerson', { title })
        : p.reason === 'moderator'
          ? t('inbox.recapRemovedOutpost', { title })
          : t('inbox.recapRemovedHost', { title });
    case 'venue_booking':
      // Names the venue and says what happened, as the web inbox does. Names are
      // isolated: one saved before #103 can still hold direction marks.
      return p.venueName && p.venueNotice
        ? // A notice newer than this build falls back to the general line.
          tDynamic(`venueNotice.${p.venueNotice}`, 'venueNotice.subject', {
            venue: isolate(p.venueName),
            title: isolate(title),
          })
        : t('venueNotice.subject', { title });
    default:
      // A kind added to the API after this build of the app shipped.
      return title ? t('inbox.eventUpdate', { title }) : t('inbox.update');
  }
}

/**
 * Where tapping an inbox row goes, the same places as the web's inbox. Joining
 * requests open the event; the account warning
 * opens nothing.
 */
export function notificationPath(n: Pick<Notification, 'kind' | 'payload'>): string | null {
  const p = n.payload;
  const event = p.eventSlug ? `/e/${encodeURIComponent(p.eventSlug)}` : null;
  const community = p.communitySlug ? `/c/${encodeURIComponent(p.communitySlug)}` : null;
  switch (n.kind) {
    case 'saved_you':
    case 'new_friend':
      return p.personUsername ? `/u/${encodeURIComponent(p.personUsername)}` : '/people';
    case 'community_request':
      return community && `${community}/members`;
    case 'community_approved':
    case 'community_event':
      // A new community event opens the event itself when the notice names one.
      return n.kind === 'community_event' && event ? event : community;
    case 'warning':
      return null;
    case 'data_export_ready':
      // The screen, never the file (ADR 0051).
      return '/your-data';
    case 'host_happening':
    case 'host_not_happening':
    case 'venue_booking':
      // The venue section lives on the manage screen, as on the web.
      return event && `${event}/manage`;
    case 'recap_photos':
      return event && `${event}/photos`;
    case 'recap_removed':
      // Your photos lists your own in every state, even after you lose access to the event.
      return '/my-photos';
    default:
      return event;
  }
}

/**
 * The in-app path a push notification asks to open. Accepts `{ path: "/e/slug" }`
 * or `{ eventSlug: "slug" }` in the push's data; anything else opens nothing.
 * Only same-app paths are allowed, so a push can't send someone to another site.
 */
export function pathFromPushData(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.path === 'string' && /^\/[a-z0-9/_-]*(\?[\w=&%-]*)?$/i.test(d.path)) {
    return d.path.startsWith('//') ? null : appPath(d.path);
  }
  if (typeof d.eventSlug === 'string' && /^[a-z0-9-]{1,120}$/i.test(d.eventSlug)) {
    return `/e/${d.eventSlug}`;
  }
  return null;
}

/**
 * The worker sends the web's paths (`/u/sam`, `/c/run-club/members`,
 * `/you/settings`). Most are also routes in the app; the few that differ are
 * mapped, and web-only pages open nothing rather than a "not found" screen.
 */
export function appPath(path: string): string | null {
  const [pathname = '', query] = path.split('?');
  const withQuery = (p: string) => (query ? `${p}?${query}` : p);
  if (pathname === '/you/settings') return '/settings';
  // The ready email's and push's link (ADR 0051): the app's own Your data screen.
  if (pathname === '/you/settings/your-data') return '/your-data';
  if (pathname === '/you/people') return '/people';
  if (pathname === '/you/crews') return '/crews';
  if (pathname === '/you/photos') return '/my-photos';
  if (/^\/e\/[^/]+\/(manage|photos)$/.test(pathname)) return withQuery(pathname);
  if (/^\/(e|u)\/[^/]+$/.test(pathname)) return withQuery(pathname);
  if (/^\/c(\/[^/]+(\/members)?)?$/.test(pathname)) return withQuery(pathname);
  const same = ['/plans', '/people', '/crews', '/settings', '/notifications', '/open-to-plans'];
  if (same.includes(pathname)) {
    return withQuery(pathname);
  }
  return null;
}
