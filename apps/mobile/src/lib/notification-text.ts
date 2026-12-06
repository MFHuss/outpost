// Inbox rows (screen 8.2) and where tapping one goes. Shared by the inbox and
// by push notification taps.
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';

type Notification = Schemas['NotificationDto'];

export function notificationText(n: Notification): string {
  const p = n.payload;
  const title = p.eventTitle ?? '';
  const name = p.personName ?? '';
  const community = p.communityName ?? '';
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
  }
}

/**
 * Manage-event, people and community screens are web-only for now (see
 * docs/architecture/mobile.md), so rows about an event open it and the rest
 * open nothing.
 */
export function notificationPath(n: Pick<Notification, 'payload'>): string | null {
  return n.payload.eventSlug ? `/e/${encodeURIComponent(n.payload.eventSlug)}` : null;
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
    return d.path.startsWith('//') ? null : d.path;
  }
  if (typeof d.eventSlug === 'string' && /^[a-z0-9-]{1,120}$/i.test(d.eventSlug)) {
    return `/e/${d.eventSlug}`;
  }
  return null;
}
