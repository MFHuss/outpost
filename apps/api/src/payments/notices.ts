import { Inject, Injectable } from '@nestjs/common';
import { t, type MessageKey } from '@outpost/i18n';
import { ENV, type Env } from '../config/env.js';
import { EMAIL_SENDER, type EmailSender } from '../notifications/email.js';
import { eventEmail, plainEmail } from '../notifications/email-templates.js';
import { PUSH_SENDER, type PushSender } from '../notifications/push.js';
import { eventHasSensitiveTag, genericEventPush } from '../notifications/push-text.js';
import {
  NotificationsService,
  type NotificationKind,
} from '../notifications/notifications.service.js';
import type { PaymentNotice } from '../outbox/messages.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { deliverOnce } from '../worker/delivery-keys.js';

/** CAD amounts in emails: "$22.00". */
export function money(cents: number, currency = 'CAD'): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(cents / 100);
}

interface NoticeCopy {
  kind: NotificationKind;
  subject: MessageKey;
  body: MessageKey;
  /** Who gets it: the attendee, or the event's host. */
  to: 'attendee' | 'host';
  path: (slug: string) => string;
}

const COPY: Record<PaymentNotice, NoticeCopy> = {
  hold_failed: {
    kind: 'payment_hold_failed',
    subject: 'email.payment.holdFailed.subject',
    body: 'email.payment.holdFailed.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  hold_fix_expired: {
    kind: 'payment_spot_released',
    subject: 'email.payment.spotReleased.subject',
    body: 'email.payment.spotReleased.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  hold_unplaced: {
    kind: 'payment_spot_released',
    subject: 'email.payment.spotReleased.subject',
    body: 'email.payment.spotReleasedUnplaced.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  happening: {
    kind: 'payment_happening',
    subject: 'email.payment.happening.subject',
    body: 'email.payment.happening.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  charged_after: {
    kind: 'payment_happening',
    subject: 'email.payment.chargedAfter.subject',
    body: 'email.payment.chargedAfter.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  not_happening: {
    kind: 'payment_not_happening',
    subject: 'email.payment.notHappening.subject',
    body: 'email.payment.notHappening.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  capture_failed: {
    kind: 'payment_spot_released',
    subject: 'email.payment.captureFailed.subject',
    body: 'email.payment.captureFailed.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  capture_failed_host: {
    kind: 'payment_host_shortfall',
    subject: 'email.payment.hostShortfall.subject',
    body: 'email.payment.hostShortfall.body',
    to: 'host',
    path: (s) => `/e/${s}/manage`,
  },
  // The event is already over: no spot was released, the host is just not paid for it.
  capture_failed_host_after: {
    kind: 'payment_host_shortfall',
    subject: 'email.payment.hostShortfall.subject',
    body: 'email.payment.hostShortfallAfter.body',
    to: 'host',
    path: (s) => `/e/${s}/manage`,
  },
  refunded: {
    kind: 'payment_refunded',
    subject: 'email.payment.refunded.subject',
    body: 'email.payment.refunded.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  waitlist_offer: {
    kind: 'waitlist_offer',
    subject: 'email.payment.waitlistOffer.subject',
    body: 'email.payment.waitlistOffer.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  waitlist_offer_expired: {
    kind: 'waitlist_offer_expired',
    subject: 'email.payment.waitlistExpired.subject',
    body: 'email.payment.waitlistExpired.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  // People on the waitlist have no hold and no spot, so neither text mentions one.
  waitlist_not_happening: {
    kind: 'payment_not_happening',
    subject: 'email.payment.notHappening.subject',
    body: 'email.payment.waitlistNotHappening.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  waitlist_event_cancelled: {
    kind: 'event_cancelled',
    subject: 'email.eventCancelled.subject',
    body: 'email.payment.waitlistEventCancelled.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
};

/**
 * Money notices (screens 4.6, 4.7, 4.8 and the refund receipt): an inbox item,
 * a push and an email, always sent, since each one is about the person's money.
 * Nothing goes to anyone who is no longer active.
 */
@Injectable()
export class PaymentNotices {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async send(participationId: string, notice: PaymentNotice) {
    const copy = COPY[notice];
    const part = await this.prisma.participation.findUnique({
      where: { id: participationId },
      include: {
        event: true,
        user: { include: { profile: true } },
        payments: { orderBy: { attempt: 'desc' } },
      },
    });
    if (!part) return;
    const event = part.event;
    const userId = copy.to === 'host' ? event.hostUserId : part.userId;
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.status !== 'active') return;

    const captured = part.payments.find((p) => p.status === 'captured');
    const refunded = await this.prisma.refund.aggregate({
      where: { payment: { participationId }, status: 'succeeded' },
      _sum: { amountCents: true },
    });
    const vars: Record<string, string> = {
      title: event.title,
      amount: money(
        captured?.amountCents ?? part.amountCents ?? event.allInPriceCents,
        event.currency,
      ),
      refund: money(refunded._sum.amountCents ?? 0, event.currency),
      name: part.user.profile?.displayName ?? '',
      deadline: part.holdFixBy
        ? new Intl.DateTimeFormat('en-CA', {
            timeZone: event.timezone,
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          }).format(part.holdFixBy)
        : '',
      offerUntil: part.offerExpiresAt
        ? new Intl.DateTimeFormat('en-CA', {
            timeZone: event.timezone,
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          }).format(part.offerExpiresAt)
        : '',
    };
    // A page staff removed answers 404 to everyone else, its host included, and
    // its title is not shown again (ADR 0056).
    const removed = event.removedAt !== null;
    const opens = !removed && (copy.to === 'host' || (await this.mayOpenPage(part)));
    const path = opens ? copy.path(event.slug) : '/plans';
    const url = new URL(path, this.env.APP_URL).toString();
    // Each step at most once per message (delivery-keys.ts): a retry after the
    // email failed sends the email, not a second inbox row or push.
    const key = `payment:${notice}`;
    await deliverOnce(this.prisma, userId, key, async () => {
      await this.notifications.create(
        this.prisma,
        userId,
        copy.kind,
        removed
          ? { eventRemoved: true }
          : {
              eventSlug: opens ? event.slug : undefined,
              eventTitle: event.title,
              startsAt: event.startsAt.toISOString(),
              personName: copy.to === 'host' ? vars.name : undefined,
              // So account deletion can find the row that names this guest (B109).
              personUsername: copy.to === 'host' ? (part.user.profile?.username ?? '') : undefined,
              personId: copy.to === 'host' ? part.userId : undefined,
              // Stored only: hides the title if staff remove the event later.
              eventId: event.id,
            },
      );
    });
    // A lock screen can be read by anyone: an event with a sensitive tag gets generic
    // text, with the same path so a tap still opens it (MOB-7, OQ-15). The inbox row
    // and the email keep the full text.
    await deliverOnce(this.prisma, userId, `${key}:push`, async () => {
      await this.push.send(
        userId,
        (await eventHasSensitiveTag(this.prisma, event.id))
          ? genericEventPush(path)
          : { title: t(copy.subject, vars), body: t(copy.body, vars), path },
      );
    });
    const settingsUrl = new URL('/you/settings', this.env.APP_URL).toString();
    await deliverOnce(this.prisma, userId, `${key}:email`, () =>
      this.email.send(
        opens
          ? eventEmail({
              to: user.email,
              subjectKey: copy.subject,
              bodyKeys: [{ key: copy.body, vars }],
              event: {
                title: event.title,
                startsAt: event.startsAt,
                timezone: event.timezone,
                url,
              },
              settingsUrl,
            })
          : plainEmail({
              to: user.email,
              subject: t(copy.subject, vars),
              paragraphs: [t(copy.body, vars)],
              link: { label: t('email.viewPlans'), url },
              settingsUrl,
            }),
      ),
    );
  }

  /**
   * Whether the event's page opens for this attendee; if not, the notice links to
   * their plans. The page answers 404 across a block with the host, and for an
   * invite-only event to anyone not on its list and with no payment history
   * there, such as someone who was only on the waitlist when it was called off.
   * An invite they still hold would open it too; that is not looked up here, so
   * they get the plans link, which always works.
   */
  private async mayOpenPage(part: {
    userId: string;
    status: string;
    paymentState: string | null;
    event: { hostUserId: string; visibility: string };
  }) {
    const { userId, event } = part;
    const blocked = await this.prisma.block.count({
      where: {
        OR: [
          { blockerId: event.hostUserId, blockedId: userId },
          { blockerId: userId, blockedId: event.hostUserId },
        ],
      },
    });
    if (blocked) return false;
    return (
      event.visibility !== 'invite_link' ||
      ['going', 'waitlisted', 'attended'].includes(part.status) ||
      part.paymentState !== null
    );
  }
}
