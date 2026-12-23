import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { VenueHostNotice } from '../outbox/messages.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';

/** Inbox kinds (screen 8.2). The web app renders each from its payload. */
export type NotificationKind =
  | 'join_request'
  | 'request_approved'
  | 'request_declined'
  | 'event_cancelled'
  | 'event_changed'
  | 'reminder'
  | 'saved_you'
  | 'new_friend'
  | 'invited'
  | 'community_event'
  | 'community_request'
  | 'community_approved'
  | 'after_event'
  | 'warning'
  // Payments (M3)
  | 'payment_hold_failed'
  | 'payment_spot_released'
  | 'payment_happening'
  | 'payment_charged'
  | 'payment_not_charged'
  | 'payment_not_happening'
  | 'payment_host_shortfall'
  | 'payment_refunded'
  | 'payment_refund_returned'
  | 'waitlist_offer'
  | 'waitlist_offer_expired'
  | 'data_export_ready'
  // Venue requests (ADR 0049); opens /e/<slug>/manage
  | 'venue_booking'
  // Event recap photos (ADR 0050); inbox only, open /e/<slug>/photos
  | 'recap_photos'
  | 'recap_removed';

export interface NotificationPayload {
  eventSlug?: string;
  eventTitle?: string;
  startsAt?: string;
  personName?: string;
  personUsername?: string;
  communitySlug?: string;
  communityName?: string;
  when?: '24h' | '2h';
  /** venue_booking only. */
  venueName?: string;
  venueNotice?: VenueHostNotice;
  /** recap_removed only: who took the photo down (host, person_in_photo, moderator), never a name. */
  reason?: string;
  /**
   * The event was removed by a moderator (ADR 0056): the row says so in plain
   * words and carries none of its text or its link.
   */
  eventRemoved?: boolean;
  /** A payment notice sent while its payment is being checked (`PaymentNotices`). */
  paymentChecking?: boolean;
  /** "Not charged" because a hold that landed is being cancelled (`checked_hold_cancelled`). */
  paymentHoldCancelled?: boolean;
  /** The spot went because the card was declined: nothing was held or charged. */
  paymentDeclined?: boolean;
}

/**
 * What a row stores. `personId` is the user id of the person it names, passed by
 * the caller, so deleting their account finds the row after a username change
 * (B109). It is never sent to the app.
 */
export interface StoredPayload extends NotificationPayload {
  personId?: string;
  /**
   * The event a row is about, for rows that carry no slug (a payment notice
   * linking to plans), so its title is hidden if staff remove it. Never sent.
   */
  eventId?: string;
}

const PAGE = 30;

/**
 * A stored payload as the inbox shows it: without the ids it is never sent with,
 * and with a removed event's text replaced (ADR 0056). `removed` holds the slugs
 * and ids of removed events. The data export uses the same view (ADR 0051).
 */
export function inboxPayload(
  { personId: _p, eventId, ...p }: StoredPayload,
  removed: Set<string>,
): NotificationPayload {
  return (p.eventSlug && removed.has(p.eventSlug)) || (eventId && removed.has(eventId))
    ? { eventRemoved: true }
    : p;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  create(
    client: Tx | PrismaService,
    userId: string,
    kind: NotificationKind,
    payload: StoredPayload,
  ) {
    return client.notification.create({
      data: { userId, kind, payload: payload as unknown as Prisma.InputJsonValue },
    });
  }

  async list(userId: string, before?: string) {
    const rows = await this.prisma.notification.findMany({
      where: { userId, ...(before && { createdAt: { lt: new Date(before) } }) },
      orderBy: { createdAt: 'desc' },
      take: PAGE + 1,
    });
    const items = rows.slice(0, PAGE);
    const payloads = items.map((n) => n.payload as unknown as StoredPayload);
    const present = (xs: (string | undefined)[]) => [
      ...new Set(xs.filter((s): s is string => !!s)),
    ];
    const gone = await this.prisma.event.findMany({
      where: {
        OR: [
          { slug: { in: present(payloads.map((p) => p.eventSlug)) } },
          { id: { in: present(payloads.map((p) => p.eventId)) } },
        ],
        removedAt: { not: null },
      },
      select: { slug: true, id: true },
    });
    const removed = new Set(gone.flatMap((e) => [e.slug, e.id]));
    return {
      items: items.map((n, i) => ({
        id: n.id,
        kind: n.kind as NotificationKind,
        payload: inboxPayload(payloads[i]!, removed),
        read: n.readAt !== null,
        createdAt: n.createdAt.toISOString(),
      })),
      nextBefore: rows.length > PAGE ? items.at(-1)!.createdAt.toISOString() : null,
    };
  }

  unreadCount(userId: string) {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(userId: string, ids?: string[]) {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null, ...(ids && { id: { in: ids } }) },
      data: { readAt: new Date() },
    });
  }
}
