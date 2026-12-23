import { Inject, Injectable } from '@nestjs/common';
import { t, type MessageKey } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import { EMAIL_SENDER, type EmailSender } from '../notifications/email.js';
import { eventEmail, plainEmail } from '../notifications/email-templates.js';
import { PUSH_SENDER, type PushSender } from '../notifications/push.js';
import { calendarFile, isUpcoming, placeLine } from '../notifications/event-details.js';
import { eventHasSensitiveTag, genericEventPush } from '../notifications/push-text.js';
import {
  NotificationsService,
  type NotificationKind,
} from '../notifications/notifications.service.js';
import type { PaymentNotice } from '../outbox/messages.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PrivatePlaces } from '../events/private-place.js';
import {
  canSeeAddress,
  canSeeLocation,
  hasOpenInvite,
  hasPaymentHistory,
  isOnList,
  mayViewEvent,
  viewerFor,
} from '../events/event-view.js';
import { deliverOnce } from '../worker/delivery-keys.js';
import { holdOutcome } from './hold-outcome.js';

/** CAD amounts in emails: "$22.00". */
export function money(cents: number, currency = 'CAD'): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency }).format(cents / 100);
}

/** "Thu 7:00 p.m.", by the same Calgary rule as the pages (ADR 0035). */
export function noticeTime(at: Date, timeZone: string): string {
  return formatInZone(at, timeZone, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

interface NoticeCopy {
  kind: NotificationKind;
  subject: MessageKey;
  body: MessageKey;
  /**
   * The body while the payment is being checked (`CHECKABLE_NOTICES`): the
   * same facts about the event and the spot, and "we're still checking" in
   * place of anything about money.
   */
  checking?: MessageKey;
  /** The subject then, when the usual one says whether the payment went through. */
  checkingSubject?: MessageKey;
  /**
   * The body when the newest payment was declined and nothing was ever held
   * (`holdOutcome`); the inbox row then carries `paymentDeclined`.
   */
  declined?: MessageKey;
  /** The body when there was no hold, for a text that says the hold is released. */
  noHold?: MessageKey;
  /** Who gets it: the attendee, or the event's host. */
  to: 'attendee' | 'host';
  path: (slug: string) => string;
}

export const COPY: Record<PaymentNotice, NoticeCopy> = {
  // The answers for a payment that was being checked (`PaymentEngine.answerCheck`).
  checked_not_charged: {
    kind: 'payment_not_charged',
    subject: 'email.payment.checkedNotCharged.subject',
    body: 'email.payment.checkedNotCharged.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  checked_refunded: {
    kind: 'payment_refunded',
    subject: 'email.payment.checkedRefunded.subject',
    body: 'email.payment.checkedRefunded.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  // The inbox row carries `paymentHoldCancelled`, so the apps don't say "didn't go through".
  checked_hold_cancelled: {
    kind: 'payment_not_charged',
    subject: 'email.payment.checkedHoldCancelled.subject',
    body: 'email.payment.checkedHoldCancelled.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  hold_failed: {
    kind: 'payment_hold_failed',
    subject: 'email.payment.holdFailed.subject',
    body: 'email.payment.holdFailed.body',
    checking: 'email.payment.holdFailed.checking',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  hold_fix_expired: {
    kind: 'payment_spot_released',
    subject: 'email.payment.spotReleased.subject',
    body: 'email.payment.spotReleased.body',
    checking: 'email.payment.spotReleased.checking',
    declined: 'email.payment.spotReleased.declined',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  hold_unplaced: {
    kind: 'payment_spot_released',
    subject: 'email.payment.spotReleased.subject',
    body: 'email.payment.spotReleasedUnplaced.body',
    checking: 'email.payment.spotReleasedUnplaced.checking',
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
  // The event is over: "is happening" would not be true in the inbox either.
  charged_after: {
    kind: 'payment_charged',
    subject: 'email.payment.chargedAfter.subject',
    body: 'email.payment.chargedAfter.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  // The event is over and the payment never went through (declined, cancelled
  // or never placed): nothing was charged, and there is no spot to give back.
  not_charged_after: {
    kind: 'payment_not_charged',
    subject: 'email.payment.notChargedAfter.subject',
    body: 'email.payment.notChargedAfter.body',
    checking: 'email.payment.notChargedAfter.checking',
    checkingSubject: 'email.payment.notChargedAfter.checkingSubject',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  // An on-session payment that failed after the person left the page (found by
  // a retry), with no time left to fix the card: the spot went straight away.
  declined_released: {
    kind: 'payment_spot_released',
    subject: 'email.payment.declinedReleased.subject',
    body: 'email.payment.declinedReleased.body',
    checking: 'email.payment.declinedReleased.checking',
    declined: 'email.payment.spotReleased.declined',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  not_happening: {
    kind: 'payment_not_happening',
    subject: 'email.payment.notHappening.subject',
    body: 'email.payment.notHappening.body',
    checking: 'email.payment.notHappening.checking',
    noHold: 'email.payment.notHappening.noHold',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  capture_failed: {
    kind: 'payment_spot_released',
    subject: 'email.payment.captureFailed.subject',
    body: 'email.payment.captureFailed.body',
    checking: 'email.payment.captureFailed.checking',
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
  // Refused at once, or reported as succeeded and then returned by the bank: a
  // person follows up (payments-alarms.md), so no date is promised.
  refund_returned: {
    kind: 'payment_refund_returned',
    subject: 'email.payment.refundReturned.subject',
    body: 'email.payment.refundReturned.body',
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
  // The offer ran out and nobody else could be offered the spot.
  waitlist_offer_lapsed: {
    kind: 'waitlist_offer_expired',
    subject: 'email.payment.waitlistLapsed.subject',
    body: 'email.payment.waitlistLapsed.body',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  // People on the waitlist have no hold and no spot, so neither text mentions one.
  waitlist_not_happening: {
    kind: 'payment_not_happening',
    subject: 'email.payment.notHappening.subject',
    body: 'email.payment.waitlistNotHappening.body',
    checking: 'email.payment.waitlistNotHappening.checking',
    to: 'attendee',
    path: (s) => `/e/${s}`,
  },
  waitlist_event_cancelled: {
    kind: 'event_cancelled',
    subject: 'email.eventCancelled.subject',
    body: 'email.payment.waitlistEventCancelled.body',
    checking: 'email.payment.waitlistEventCancelled.checking',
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
    private readonly privatePlaces: PrivatePlaces,
    private readonly logger: PinoLogger,
  ) {}

  async send(
    participationId: string,
    notice: PaymentNotice,
    opts: { checking?: boolean; answers?: string[]; refundId?: string } = {},
  ) {
    const base = COPY[notice];
    const checking = !!opts.checking && !!base.checking;
    // "Refunded" names the refund it is about. Only a message queued before
    // refunds were named (no `refundId`) gives the total, and says so (E005).
    const total = notice === 'refunded' && !opts.refundId;
    let copy = checking
      ? { ...base, body: base.checking!, subject: base.checkingSubject ?? base.subject }
      : total
        ? { ...base, body: 'email.payment.refunded.totalBody' as MessageKey }
        : base;
    const part = await this.prisma.participation.findUnique({
      where: { id: participationId },
      include: {
        event: {
          include: {
            cohosts: { select: { userId: true } },
            venue: { select: { name: true, address: true } },
          },
        },
        user: { include: { profile: true } },
        payments: { orderBy: { attempt: 'desc' } },
      },
    });
    if (!part) return;
    const event = part.event;
    const userId = copy.to === 'host' ? event.hostUserId : part.userId;
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.status !== 'active') return;

    // A hold is only said to be released when there was one. Unsure while a
    // payment is being checked, and then the "checking" text says no more.
    const outcome = holdOutcome(part.payments[0], event);
    const declined = !checking && outcome === 'declined' && !!base.declined;
    if (declined) copy = { ...copy, body: base.declined! };
    else if (!checking && outcome !== 'placed' && base.noHold)
      copy = { ...copy, body: base.noHold };

    // The answer to a check is about the payments checked: those found charged
    // are the ones refunded in full. Otherwise the newest charge.
    const answered = part.payments.filter(
      (p) => opts.answers?.includes(p.id) && p.status === 'captured',
    );
    const captured = answered.length
      ? { amountCents: answered.reduce((sum, p) => sum + p.amountCents, 0) }
      : part.payments.find((p) => p.status === 'captured');
    // With two payments being checked, the refund of the one found first can go
    // through, and its "Refunded" go out, before this answer (review of #106,
    // point 5). Written now, the answer then says the money was refunded, not
    // that it will be, and promises no other message. While any refund of the
    // checked charges has not gone through, its "Refunded" comes after this.
    if (notice === 'checked_refunded' && answered.length) {
      const notDone = await this.prisma.refund.count({
        where: { paymentId: { in: answered.map((p) => p.id) }, status: { not: 'succeeded' } },
      });
      if (!notDone) {
        copy = {
          ...copy,
          subject: 'email.payment.checkedRefunded.doneSubject',
          body: 'email.payment.checkedRefunded.doneBody',
        };
      }
    }
    // The refund this notice is about, whatever its row says now: a refund the
    // bank returned and the provider later confirmed is still `failed` here.
    const refundCents = opts.refundId
      ? ((
          await this.prisma.refund.findFirst({
            where: { id: opts.refundId, payment: { participationId } },
            select: { amountCents: true },
          })
        )?.amountCents ?? 0)
      : ((
          await this.prisma.refund.aggregate({
            where: { payment: { participationId }, status: 'succeeded' },
            _sum: { amountCents: true },
          })
        )._sum.amountCents ?? 0);
    // A page staff removed answers 404 to everyone else, its host included, and
    // its title is not shown again (ADR 0056): not in the inbox, the push or the
    // email, whenever the notice was queued.
    const removed = event.removedAt !== null;
    const vars: Record<string, string> = {
      title: removed ? t('email.payment.removedTitle') : event.title,
      amount: money(
        captured?.amountCents ?? part.amountCents ?? event.allInPriceCents,
        event.currency,
      ),
      refund: money(refundCents, event.currency),
      name: part.user.profile?.displayName ?? '',
      deadline: part.holdFixBy ? noticeTime(part.holdFixBy, event.timezone) : '',
      offerUntil: part.offerExpiresAt ? noticeTime(part.offerExpiresAt, event.timezone) : '',
    };
    const own = copy.to === 'host' ? null : part;
    const opens = await this.mayOpenPage(event, userId, own);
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
              // The apps say "we're still checking" instead of anything about money.
              paymentChecking: checking || undefined,
              // The apps say the card didn't go through, not only that the spot went.
              paymentDeclined: declined || undefined,
              // A hold was placed and is being cancelled, not a payment that failed.
              paymentHoldCancelled: notice === 'checked_hold_cancelled' || undefined,
            },
      );
    });
    // A lock screen can be read by anyone: an event with a sensitive tag gets generic
    // text, with the same path so a tap still opens it (MOB-7, OQ-15). The inbox row
    // and the email keep the full text. A removed event gets the generic text too.
    await deliverOnce(this.prisma, userId, `${key}:push`, async () => {
      await this.push.send(
        userId,
        removed || (await eventHasSensitiveTag(this.prisma, event.id))
          ? genericEventPush(path)
          : { title: t(copy.subject, vars), body: t(copy.body, vars), path },
      );
    });
    const settingsUrl = new URL('/you/settings', this.env.APP_URL).toString();
    await deliverOnce(this.prisma, userId, `${key}:email`, async () => {
      // "It's happening" is also the confirmation of the spot, so it has what
      // "You're in" has: the place, by the same rule, and a calendar file. Not once
      // the event is off or over, or the spot is gone: only the charge is true then.
      const confirms =
        notice === 'happening' && opens && part.status === 'going' && isUpcoming(event);
      const viewer = viewerFor(event, userId, own);
      const mayHavePlace = event.venue ? canSeeLocation(event, viewer) : canSeeAddress(viewer);
      const place = confirms && mayHavePlace ? await this.placeFor(event) : undefined;
      await this.email.send(
        opens
          ? eventEmail({
              to: user.email,
              subjectKey: copy.subject,
              bodyKeys: [
                { key: copy.body, vars },
                ...(confirms ? [{ key: 'email.joined.calendar' as const }] : []),
              ],
              event: {
                title: event.title,
                startsAt: event.startsAt,
                timezone: event.timezone,
                place,
                url,
              },
              settingsUrl,
              attachments: confirms ? [calendarFile(event, { url, place })] : undefined,
            })
          : plainEmail({
              to: user.email,
              subject: t(copy.subject, vars),
              paragraphs: [t(copy.body, vars)],
              link: { label: t('email.viewPlans'), url },
              settingsUrl,
            }),
      );
    });
  }

  /**
   * The place, or nothing when it can't be read (a private address that doesn't
   * decrypt): this email is the receipt for a charge, and must go out either way.
   * Only the kind of error is logged, never its text, which could hold the address.
   */
  private async placeFor(event: Parameters<typeof placeLine>[1]) {
    try {
      return await placeLine(this.privatePlaces, event);
    } catch (err) {
      this.logger.error(
        { eventId: event.id, error: (err as Error)?.name },
        'payment_notice_address_unreadable',
      );
      return undefined;
    }
  }

  /**
   * Whether the event's page opens for the recipient, by the page's own rule
   * (mayViewEvent, as the notifier's eventAccess applies it); if not, the notice
   * links to their plans. A removed event opens for nobody (ADR 0056). The host
   * always may; a guest not across a block, on an invite-only event, needs a
   * place on the list, an invite that still stands, or payment history there.
   */
  private async mayOpenPage(
    event: {
      id: string;
      status: string;
      endsAt: Date;
      allInPriceCents: number;
      visibility: string;
      hostUserId: string;
      removedAt: Date | null;
      cohosts: { userId: string }[];
    },
    userId: string,
    own: { status: string; paymentState: string | null } | null,
  ): Promise<boolean> {
    if (event.removedAt) return false;
    const viewer = viewerFor(event, userId, own);
    const blockedWithHost =
      viewer.role !== 'host' &&
      (await this.prisma.block.count({
        where: {
          OR: [
            { blockerId: event.hostUserId, blockedId: userId },
            { blockerId: userId, blockedId: event.hostUserId },
          ],
        },
      })) > 0;
    const visible = await mayViewEvent(event, viewer, {
      blockedWithHost,
      onList: isOnList(own),
      paymentHistory: hasPaymentHistory(own),
      // A notice never carries the invite-link token.
      hasInviteToken: false,
      hasOpenInvite: () => hasOpenInvite(this.prisma, event.id, userId),
    });
    return visible !== null;
  }
}
