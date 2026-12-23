import { Inject, Injectable } from '@nestjs/common';
import type { MessageKey } from '@outpost/i18n';
import { buildIcs } from '../common/ics.js';
import { ENV, type Env } from '../config/env.js';
import { EMAIL_SENDER, type Email, type EmailSender } from '../notifications/email.js';
import type { OutboxMessages } from '../outbox/messages.js';
import { eventEmail, formatWhen, plainEmail } from '../notifications/email-templates.js';
import { calendarFile, isUpcoming, placeLine } from '../notifications/event-details.js';
import { PUSH_SENDER, type PushSender } from '../notifications/push.js';
import { eventHasSensitiveTag, genericEventPush } from '../notifications/push-text.js';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import {
  NotificationsService,
  type NotificationKind,
} from '../notifications/notifications.service.js';
import type { RecapRemovedNotice, VenueHostNotice } from '../outbox/messages.js';
import { RecapAccess } from '../recaps/recap-access.js';
import { recapState } from '../recaps/recap-policy.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { shownCancelReason } from '../events/cancel-reason.js';
import { PrivatePlaces } from '../events/private-place.js';
import {
  canSeeAddress,
  canSeeLocation,
  hasOpenInvite,
  hasPaymentHistory,
  isOnList,
  mayViewEvent,
  standingInvite,
  viewerFor,
} from '../events/event-view.js';
import { createHash } from 'node:crypto';
import { deliverOnce } from './delivery-keys.js';
import { currentMessageId, withMessage } from './message-context.js';

type Pref =
  | 'join_requests'
  | 'request_results'
  | 'event_changes'
  | 'reminders'
  | 'invites'
  | 'social'
  | 'community_events'
  | 'after_event'
  | 'always';

const eventWithPlace = {
  venue: { select: { name: true, address: true } },
  cohosts: { select: { userId: true } },
} as const;

/** A host hears about requests from one person for one event or community at most once in this time. */
export const REQUEST_NOTICE_GAP_MS = 24 * 60 * 60 * 1000;

/**
 * People told about a new community event, or a new recap photo, per message
 * (F006). The rest go in the next part, a message at the back of the queue, so
 * payment, waitlist and join notices take turns with a large fan-out.
 */
export const FAN_OUT_PAGE = 200;

/** Part of a recipient list, in user id order: after `after`, up to `upTo`. */
interface PageRange {
  after?: string;
  upTo?: string;
  take?: number;
}

/** The outbox message for the next part of a fan-out. */
type NextPart = {
  [K in 'notifications.community_event_part' | 'notifications.recap_posted_part']: {
    messageType: K;
    aggregateType: string;
    aggregateId: string;
    payload: OutboxMessages[K];
  };
}['notifications.community_event_part' | 'notifications.recap_posted_part'];

/**
 * The id of the part that follows the one starting after `start` (the first
 * message: its own id). The same however often it is worked out, so a part
 * handled again adds no second copy of the next one: the outbox skips the row,
 * and the dispatcher a message already done. A version 8 (custom) UUID from a
 * SHA-256 of the two.
 */
export function fanOutPartId(origin: string, start: string): string {
  const h = createHash('sha256').update(`${origin}:${start}`).digest('hex').split('');
  h[12] = '8';
  h[16] = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

type EventRow = NonNullable<Awaited<ReturnType<Notifier['loadEvent']>>>;

/**
 * Turns domain messages into inbox items and emails (screen 8.2 and section 13
 * of the screen inventory), plus push to the mobile app. One preference per
 * kind covers email and push; the inbox always gets the item.
 */
@Injectable()
export class Notifier {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(ENV) private readonly env: Env,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
    private readonly privatePlaces: PrivatePlaces,
    private readonly recaps: RecapAccess,
  ) {}

  /**
   * Rows a message names can be gone by delivery time (deleted accounts,
   * removed events). That is a no-op, not an error to retry until the
   * dead-letter queue (security review WRK-11).
   */
  loadEvent(eventId: string) {
    return this.prisma.event.findUnique({ where: { id: eventId }, include: eventWithPlace });
  }

  /**
   * The event, only while it is still to come: not removed, not cancelled or
   * called off, not over. Every notice that asks someone to come, confirms a
   * place or adds the event to a calendar goes out only for these. A message
   * handled late or again (a retry, a slow relay, a parallel worker) after the
   * host cancelled must not tell anyone "you're in" or "the time changed", or put
   * the event back in their calendar (E004).
   */
  private async loadUpcoming(eventId: string) {
    const event = await this.loadEvent(eventId);
    return event && isUpcoming(event) ? event : null;
  }

  /** One step of a notice, at most once per message (delivery-keys.ts, shared with payment notices). */
  private once(userId: string, kind: string, send: () => Promise<void>): Promise<void> {
    return deliverOnce(this.prisma, userId, kind, send);
  }

  /** Whether this message already did this step for this person (an earlier, failed try). */
  private async deliveredByThisMessage(userId: string, kind: string): Promise<boolean> {
    const messageId = currentMessageId();
    if (!messageId) return false;
    const row = await this.prisma.notificationDelivery.findUnique({
      where: { messageId_userId_kind: { messageId, userId, kind } },
    });
    return !!row;
  }

  /**
   * Sends to each recipient in turn. One recipient's failure (a rejected
   * address, a throttled email service) doesn't stop the others; the first
   * error is thrown once everyone has been tried, so the queue retries the
   * message and the delivery keys skip whoever was already reached.
   */
  private async each<T>(items: T[], send: (item: T) => Promise<void>): Promise<void> {
    const failures: unknown[] = [];
    for (const item of items) {
      try {
        await send(item);
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(failures, `${failures.length} recipients were not reached`);
    }
  }

  private url(path: string) {
    return new URL(path, this.env.APP_URL).toString();
  }

  /**
   * The recipient, if they are still active. Nothing at all is created for
   * anyone else: in-flight messages for a deleted or suspended person would
   * otherwise leave inbox rows naming other people (T07, WRK-5).
   */
  private async activeRecipient(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    return user?.status === 'active' ? user : null;
  }

  /**
   * Checks made when the message was queued can be stale by delivery time: a
   * block in either direction, made since, stops a notification about the other
   * person (T03, WRK-6).
   */
  private async blockedBetween(a: string, b: string): Promise<boolean> {
    if (a === b) return false;
    const n = await this.prisma.block.count({
      where: {
        OR: [
          { blockerId: a, blockedId: b },
          { blockerId: b, blockedId: a },
        ],
      },
    });
    return n > 0;
  }

  /** The recipient muted invites from this person (T10, WRK-6). */
  private async mutedInvites(userId: string, fromUserId: string): Promise<boolean> {
    const mute = await this.prisma.inviteMute.findUnique({
      where: { userId_mutedUserId: { userId, mutedUserId: fromUserId } },
    });
    return !!mute;
  }

  /**
   * Whether this person may still see this event, and its place, by the event
   * page's own rule (mayViewEvent, canSeeLocation, canSeeAddress) applied to
   * their status now. Every notice about an event passes through here before
   * anything is created or sent, whatever its kind: a block with the host made
   * since they joined, an event made invite-only, or a spot given up all hold.
   * Null means nothing goes out at all.
   *
   * One exception, `evenAcrossBlock` (cancellations): someone still going, or
   * with a payment on the event (a commitment, a hold or a charge), is told
   * across a block, since their plans or money depend on it. Paid spots survive
   * a block (open-questions.md). They get `page: false`: no place, no calendar
   * file and no link to the event page, which is a 404 for them.
   *
   * `inviteId` (the invited notice): that one invite must still stand, unanswered
   * and from a sender who could still send it (standingInvite), on any event; on
   * an invite-link event it is also what opens the event to them.
   */
  private async eventAccess(
    event: EventRow,
    userId: string,
    opts: { evenAcrossBlock?: boolean; inviteId?: string } = {},
  ): Promise<{ place: boolean; page: boolean } | null> {
    const own = await this.prisma.participation.findUnique({
      where: { eventId_userId: { eventId: event.id, userId } },
      select: { status: true, paymentState: true },
    });
    const viewer = viewerFor(event, userId, own?.status);
    const blockedWithHost =
      viewer.role !== 'host' && (await this.blockedBetween(userId, event.hostUserId));
    let inviteCheck: Promise<boolean> | undefined;
    const inviteStands = () =>
      (inviteCheck ??= standingInvite(this.prisma, event.id, userId, {
        inviteId: opts.inviteId!,
      }).then((i) => i !== null));
    const visible = await mayViewEvent(event, viewer, {
      blockedWithHost,
      onList: isOnList(own),
      paymentHistory: hasPaymentHistory(own),
      // A notice never carries the invite-link token.
      hasInviteToken: false,
      hasOpenInvite: opts.inviteId
        ? inviteStands
        : () => hasOpenInvite(this.prisma, event.id, userId),
    });
    if (visible && opts.inviteId && !(await inviteStands())) return null;
    if (visible) {
      return {
        place: event.venue ? canSeeLocation(event, viewer) : canSeeAddress(viewer),
        page: true,
      };
    }
    const committed = !!own && (own.status === 'going' || own.paymentState !== null);
    if (opts.evenAcrossBlock && blockedWithHost && committed) return { place: false, page: false };
    return null;
  }

  private async wants(userId: string, pref: Pref) {
    if (pref === 'always') return true;
    const s = await this.prisma.userSettings.findUnique({ where: { userId } });
    return (s?.notificationPrefs as Record<string, boolean> | undefined)?.[pref] !== false;
  }

  private async notify(opts: {
    userId: string;
    kind?: NotificationKind;
    pref: Pref;
    event: EventRow;
    subjectKey: MessageKey;
    bodyKeys: { key: MessageKey; vars?: Record<string, string | number> }[];
    withPlace: boolean;
    attachIcs?: 'publish' | 'cancel';
    extra?: {
      personName?: string;
      personUsername?: string;
      /** The user id of the person named, for account deletion (B109). */
      personId?: string;
      when?: '24h' | '2h';
      communitySlug?: string;
      communityName?: string;
      /** Kept on the row, never sent: hides the title if staff remove the event. */
      eventId?: string;
      /** recap_removed: who took the photo down. */
      reason?: string;
      /** host_happening: how many are in. */
      peopleIn?: number;
    };
    /** For hosts: the push and the email open the manage page. */
    managePage?: boolean;
    /** Inbox and push, no email (community posts, after-event prompts). */
    pushOnly?: boolean;
    /** The inbox row only: no push, no email (recap photos, ADR 0050). */
    inboxOnly?: boolean;
    /**
     * Run in one transaction with the inbox row: false means no row. For a limit
     * that must hold when several messages arrive at once (it takes a lock).
     */
    gate?: (tx: Tx) => Promise<boolean>;
    /** The person this is about, if any: nothing is sent across a block. */
    aboutUserId?: string;
    /** Cancellations only: see eventAccess. */
    evenAcrossBlock?: boolean;
    /** The invited notice: see eventAccess. */
    inviteId?: string;
  }) {
    const { event } = opts;
    // Read again for each person: a cancel can commit while a long list is sent.
    if (opts.attachIcs === 'publish' && !(await this.loadUpcoming(event.id))) return;
    const user = await this.activeRecipient(opts.userId);
    if (!user) return;
    if (opts.aboutUserId && (await this.blockedBetween(opts.userId, opts.aboutUserId))) return;
    const access = await this.eventAccess(event, opts.userId, {
      evenAcrossBlock: opts.evenAcrossBlock,
      inviteId: opts.inviteId,
    });
    if (!access) return;
    const key = opts.kind ?? opts.subjectKey;
    const kind = opts.kind;
    if (kind) {
      await this.once(opts.userId, key, async () => {
        const payload = {
          // Without the page, the inbox item opens nothing. The id is always kept,
          // so the title is hidden if staff remove the event (ADR 0056), slug or not.
          ...(access.page && { eventSlug: event.slug }),
          eventId: event.id,
          eventTitle: event.title,
          startsAt: event.startsAt.toISOString(),
          ...opts.extra,
        };
        const { gate } = opts;
        if (!gate) {
          await this.notifications.create(this.prisma, opts.userId, kind, payload);
          return;
        }
        await this.prisma.$transaction(async (tx) => {
          if (await gate(tx)) await this.notifications.create(tx, opts.userId, kind, payload);
        });
      });
    }
    if (opts.inboxOnly) return;
    if (!(await this.wants(opts.userId, opts.pref))) return;
    const vars = { title: event.title, ...opts.bodyKeys[0]?.vars };
    const path = !access.page
      ? '/plans'
      : opts.managePage
        ? `/e/${event.slug}/manage`
        : `/e/${event.slug}`;
    await this.once(opts.userId, `${key}:push`, async () => {
      // A lock screen can be read by anyone: an event with a sensitive tag gets
      // generic text, with the same path so a tap still opens it (MOB-7).
      await this.push.send(
        opts.userId,
        (await eventHasSensitiveTag(this.prisma, event.id))
          ? genericEventPush(path)
          : {
              title: t(opts.subjectKey, vars),
              body: opts.bodyKeys[0] ? t(opts.bodyKeys[0].key, vars) : '',
              path,
            },
      );
    });
    if (opts.pushOnly) return;
    await this.once(opts.userId, `${key}:email`, async () => {
      if (!access.page) {
        // The time, and a link to their plans: no place, no calendar file.
        await this.email.send(
          plainEmail({
            to: user.email,
            subject: t(opts.subjectKey, vars),
            paragraphs: [
              ...opts.bodyKeys.map(({ key: k, vars: v }) => t(k, { title: event.title, ...v })),
              formatWhen(event.startsAt, event.timezone),
            ],
            link: { label: t('email.viewPlans'), url: this.url('/plans') },
            settingsUrl: this.url('/you/settings'),
          }),
        );
        return;
      }
      // A private address is read (decrypted) only for someone who may have it.
      const place =
        opts.withPlace && access.place ? await placeLine(this.privatePlaces, event) : undefined;
      await this.email.send(
        eventEmail({
          to: user.email,
          subjectKey: opts.subjectKey,
          bodyKeys: opts.bodyKeys,
          event: {
            title: event.title,
            startsAt: event.startsAt,
            timezone: event.timezone,
            place,
            url: this.url(path),
          },
          settingsUrl: this.url('/you/settings'),
          attachments: opts.attachIcs
            ? [
                calendarFile(event, {
                  url: this.url(`/e/${event.slug}`),
                  place,
                  cancelled: opts.attachIcs === 'cancel',
                }),
              ]
            : undefined,
        }),
      );
    });
  }

  async participationRequested(participationId: string) {
    const p = await this.prisma.participation.findUnique({
      where: { id: participationId },
      include: { user: { include: { profile: true } } },
    });
    if (!p || p.status !== 'requested') return;
    const event = await this.loadUpcoming(p.eventId);
    if (!event) return;
    if (
      await this.requestToldToday(event.hostUserId, 'join_request', p.userId, { eventId: event.id })
    ) {
      return;
    }
    const name = p.user.profile?.displayName ?? '';
    await this.notify({
      userId: event.hostUserId,
      kind: 'join_request',
      pref: 'join_requests',
      event,
      subjectKey: 'email.requestReceived.subject',
      bodyKeys: [
        { key: 'email.requestReceived.body', vars: { name } },
        ...(p.requestNote
          ? [{ key: 'email.requestReceived.note' as const, vars: { note: p.requestNote } }]
          : []),
      ],
      withPlace: true,
      // The id too, so account deletion can find this row (B109).
      extra: {
        personName: name,
        personUsername: p.user.profile?.username ?? '',
        personId: p.userId,
      },
      aboutUserId: p.userId,
    });
  }

  async participationDecided(participationId: string, approved: boolean) {
    const p = await this.prisma.participation.findUnique({ where: { id: participationId } });
    // Re-read at delivery (WRK-3): an approval that was since cancelled must not
    // send the address, and a stale message must not contradict the current state.
    if (!p || p.status !== (approved ? 'going' : 'declined')) return;
    const event = await this.loadUpcoming(p.eventId);
    if (!event) return;
    await this.notify({
      userId: p.userId,
      kind: approved ? 'request_approved' : 'request_declined',
      pref: 'request_results',
      event,
      subjectKey: approved ? 'email.requestApproved.subject' : 'email.requestDeclined.subject',
      bodyKeys: [{ key: approved ? 'email.requestApproved.body' : 'email.requestDeclined.body' }],
      withPlace: approved,
      attachIcs: approved ? 'publish' : undefined,
    });
  }

  /** "You're in" with a calendar file. Always sent: it's the receipt for joining. */
  async participationJoined(participationId: string) {
    const p = await this.prisma.participation.findUnique({ where: { id: participationId } });
    if (!p || p.status !== 'going') return;
    // Nothing about a removed event names it or adds it to a calendar (eventRemoved
    // is the one notice that goes out), nor about one cancelled or over since.
    const event = await this.loadUpcoming(p.eventId);
    if (!event) return;
    await this.notify({
      userId: p.userId,
      pref: 'always',
      event,
      subjectKey: 'email.joined.subject',
      bodyKeys: [{ key: 'email.joined.body' }, { key: 'email.joined.calendar' }],
      withPlace: true,
      attachIcs: 'publish',
    });
  }

  async eventCancelled(eventId: string) {
    const event = await this.loadEvent(eventId);
    if (!event) return;
    // Never says who cancelled: staff do too, by suspending the host.
    const reason = shownCancelReason(event);
    // Everyone who was going or waiting (outbox/messages.ts). Paid waitlists are
    // closed before this runs, so their rows are already 'cancelled' (B081).
    const people = await this.prisma.participation.findMany({
      where: { eventId, status: { in: ['going', 'requested', 'waitlisted'] } },
    });
    await this.each(people, (p) =>
      this.notify({
        userId: p.userId,
        kind: 'event_cancelled',
        pref: 'event_changes',
        event,
        subjectKey: 'email.eventCancelled.subject',
        bodyKeys: [
          { key: 'email.eventCancelled.body' },
          ...(reason ? [{ key: 'email.eventCancelled.reason' as const, vars: { reason } }] : []),
        ],
        withPlace: true,
        attachIcs: p.status === 'going' ? 'cancel' : undefined,
        // A paid spot can outlive a block; its holder must still hear (eventAccess).
        evenAcrossBlock: true,
      }),
    );
  }

  /**
   * A moderator removed the event, with every date of its series (ADR 0056). Its
   * hosts and guests hear it once, in plain words: the date, not the title or a
   * link, since the event is hidden from them now.
   */
  async eventRemoved(notice: OutboxMessages['notifications.event_removed']) {
    // Everything comes from the message, fixed at removal: a restore since then
    // leaves the cancelled dates cancelled, so the people are told regardless.
    const when = (iso: string) => formatWhen(new Date(iso), notice.timezone);
    const base = {
      kind: 'event_cancelled' as const,
      payload: { eventRemoved: true },
      link: { path: '/help/guidelines', labelKey: 'email.viewGuidelines' as const },
    };
    // One notice per person, all their dates in it. Each person is tried on their
    // own, and the delivery keys of notifyPlain make a retry skip whoever was
    // already told, step by step.
    const people = [
      ...notice.hosts.map((userId) => ({ userId, host: true as const })),
      ...notice.guests.map((g) => ({ ...g, host: false as const })),
    ];
    await this.each(people, (g) => {
      if (g.host) {
        return this.notifyPlain({
          ...base,
          userId: g.userId,
          pref: 'always',
          subjectKey: 'email.eventRemoved.hostSubject',
          bodyKey: 'email.eventRemoved.hostBody',
          vars: { when: when(notice.startsAt) },
        });
      }
      const upcoming = g.upcoming.length > 0;
      // Nothing still to come: a date that was over, else one already cancelled.
      const cancelledOnly = !upcoming && !g.lastPast && !!g.lastCancelled;
      return this.notifyPlain({
        ...base,
        userId: g.userId,
        pref: 'event_changes',
        subjectKey: 'email.eventRemoved.guestSubject',
        bodyKey: upcoming
          ? 'email.eventRemoved.guestBody'
          : cancelledOnly
            ? 'email.eventRemoved.guestCancelledBody'
            : 'email.eventRemoved.guestPastBody',
        vars: upcoming
          ? { dates: g.upcoming.map((d) => when(d.startsAt)).join('; ') }
          : { when: when(g.lastPast ?? g.lastCancelled ?? notice.startsAt) },
        // A cancel for each calendar entry, matched by its UID, naming neither the
        // event nor the place.
        attachments: g.upcoming
          .filter((d) => d.calendar)
          .map((d) => ({
            filename: 'cancelled.ics',
            contentType: 'text/calendar; method=CANCEL',
            content: buildIcs({
              uid: `${d.eventId}@outpost`,
              title: t('email.eventRemoved.calendarSummary'),
              startsAt: new Date(d.startsAt),
              endsAt: new Date(d.endsAt),
              sequence: Math.floor(Date.now() / 1000),
              cancelled: true,
            }),
          })),
      });
    });
  }

  async eventChanged(eventId: string) {
    const event = await this.loadUpcoming(eventId);
    if (!event) return;
    const going = await this.prisma.participation.findMany({ where: { eventId, status: 'going' } });
    await this.each(going, (p) =>
      this.notify({
        userId: p.userId,
        kind: 'event_changed',
        pref: 'event_changes',
        event,
        subjectKey: 'email.eventChanged.subject',
        bodyKeys: [{ key: 'email.eventChanged.body' }],
        withPlace: true,
        attachIcs: 'publish',
      }),
    );
  }

  async reminder(eventId: string, when: '24h' | '2h') {
    const event = await this.loadEvent(eventId);
    if (!event || event.removedAt) return;
    if (!['open', 'confirmed'].includes(event.status)) return;
    // A delayed or retried message must not say "starts in 2 hours" afterwards.
    if (event.startsAt.getTime() <= Date.now()) return;
    const going = await this.prisma.participation.findMany({ where: { eventId, status: 'going' } });
    const key = when === '24h' ? 'reminder24h' : 'reminder2h';
    await this.each(going, (p) =>
      this.notify({
        userId: p.userId,
        kind: 'reminder',
        pref: 'reminders',
        event,
        subjectKey: `email.${key}.subject`,
        bodyKeys: [{ key: `email.${key}.body` }],
        withPlace: true,
        extra: { when },
      }),
    );
  }

  /**
   * Go/no-go decided a paid event: the host and co-hosts hear the result, by the
   * same setting as changes to a plan and answers from a venue. No amounts, so
   * nobody reads one they may not see. Nothing once the host has cancelled an
   * event that was on, or staff removed it: "it's happening" is not true then.
   */
  async goNoGo(eventId: string, happening: boolean, peopleIn: number) {
    const event = await this.loadEvent(eventId);
    if (!event || event.removedAt) return;
    if (happening ? !isUpcoming(event) : event.status !== 'not_happening') return;
    const hosts = new Set([event.hostUserId, ...event.cohosts.map((c) => c.userId)]);
    const copy = happening ? 'hostHappening' : 'hostNotHappening';
    await this.each([...hosts], (userId) =>
      this.notify({
        userId,
        kind: happening ? 'host_happening' : 'host_not_happening',
        pref: 'event_changes',
        event,
        subjectKey: `email.${copy}.subject`,
        bodyKeys: [{ key: `email.${copy}.body`, vars: { count: peopleIn } }],
        withPlace: happening,
        extra: happening ? { peopleIn } : undefined,
        managePage: true,
      }),
    );
  }

  /** Notifications about people or communities rather than one event. */
  private async notifyPlain(opts: {
    userId: string;
    kind: NotificationKind;
    pref: Pref;
    payload: {
      personName?: string;
      personUsername?: string;
      personId?: string;
      communitySlug?: string;
      communityName?: string;
      eventSlug?: string;
      eventTitle?: string;
      eventRemoved?: boolean;
    };
    subjectKey: MessageKey;
    bodyKey: MessageKey;
    vars: Record<string, string>;
    link: { path: string; labelKey: MessageKey };
    email?: boolean;
    attachments?: Email['attachments'];
    /** The person this is about, if any: nothing is sent across a block. */
    aboutUserId?: string;
    /** More paragraphs for the email, after the body. */
    extraKeys?: MessageKey[];
    /** Replaces the email's usual footer. */
    footerKey?: MessageKey;
  }) {
    const user = await this.activeRecipient(opts.userId);
    if (!user) return;
    if (opts.aboutUserId && (await this.blockedBetween(opts.userId, opts.aboutUserId))) return;
    await this.once(opts.userId, opts.kind, async () => {
      await this.notifications.create(this.prisma, opts.userId, opts.kind, opts.payload);
    });
    if (!(await this.wants(opts.userId, opts.pref))) return;
    await this.once(opts.userId, `${opts.kind}:push`, () =>
      this.push.send(opts.userId, {
        title: t(opts.subjectKey, opts.vars),
        body: t(opts.bodyKey, opts.vars),
        path: opts.link.path,
      }),
    );
    if (opts.email === false) return;
    await this.once(opts.userId, `${opts.kind}:email`, () =>
      this.email.send(
        plainEmail({
          to: user.email,
          subject: t(opts.subjectKey, opts.vars),
          paragraphs: [
            t(opts.bodyKey, opts.vars),
            ...(opts.extraKeys ?? []).map((key) => t(key, opts.vars)),
          ],
          link: { label: t(opts.link.labelKey), url: this.url(opts.link.path) },
          settingsUrl: this.url('/you/settings'),
          attachments: opts.attachments,
          ...(opts.footerKey && { footer: t(opts.footerKey) }),
        }),
      ),
    );
  }

  private async personName(userId: string) {
    const p = await this.prisma.profile.findUnique({ where: { userId } });
    return { name: p?.displayName ?? '', username: p?.username ?? '' };
  }

  /**
   * Whether this person was already told about the other one this way. Saving,
   * unsaving and saving again would otherwise notify a stranger every time
   * (T11, API-7): each kind goes out once per pair. Keyed on the person's id,
   * which every such notice carries: a username can be empty or change (F002).
   */
  private async alreadyTold(userId: string, kind: NotificationKind, aboutId: string) {
    const n = await this.prisma.notification.count({
      where: { userId, kind, payload: { path: ['personId'], equals: aboutId } },
    });
    return n > 0;
  }

  /**
   * Told by an earlier message, not by an earlier try of this one: a retry
   * after the email failed must still send it (B134).
   */
  private async toldBefore(userId: string, kind: NotificationKind, aboutId: string) {
    if (!(await this.alreadyTold(userId, kind, aboutId))) return false;
    return !(await this.deliveredByThisMessage(userId, kind));
  }

  /**
   * Whether an earlier message already told this host about a request from this
   * person for the same event or community in the last day. Asking, withdrawing
   * and asking again would otherwise send a new notice each time (D006, D013):
   * the request still shows in the host's list, but nobody is told twice a day.
   */
  private async requestToldToday(
    userId: string,
    kind: 'join_request' | 'community_request',
    personId: string,
    about: { eventId: string } | { communitySlug: string },
  ) {
    const [path, value] =
      'eventId' in about ? ['eventId', about.eventId] : ['communitySlug', about.communitySlug];
    const n = await this.prisma.notification.count({
      where: {
        userId,
        kind,
        createdAt: { gt: new Date(Date.now() - REQUEST_NOTICE_GAP_MS) },
        AND: [
          { payload: { path: ['personId'], equals: personId } },
          { payload: { path: [path], equals: value } },
        ],
      },
    });
    return n > 0 && !(await this.deliveredByThisMessage(userId, kind));
  }

  /** "Sam saved you" (a friend request), or "You and Sam are now friends". */
  async personSaved(saverId: string, savedId: string, friends: boolean) {
    const kind = friends ? 'new_friend' : 'saved_you';
    const saver = await this.personName(saverId);
    // The two people are told independently: a failure telling one (an email
    // error, say) neither stops nor repeats telling the other.
    await this.each([savedId, saverId], async (userId) => {
      if (userId === savedId) {
        if (await this.toldBefore(savedId, kind, saverId)) return;
        await this.notifyPlain({
          userId: savedId,
          kind,
          pref: 'social',
          payload: { personName: saver.name, personUsername: saver.username, personId: saverId },
          subjectKey: friends ? 'email.newFriend.subject' : 'email.savedYou.subject',
          bodyKey: friends ? 'email.newFriend.body' : 'email.savedYou.body',
          vars: { name: saver.name },
          link: { path: `/u/${saver.username}`, labelKey: 'email.viewProfile' },
          aboutUserId: saverId,
        });
        return;
      }
      if (!friends) return;
      const saved = await this.personName(savedId);
      if (await this.toldBefore(saverId, 'new_friend', savedId)) return;
      if (!(await this.activeRecipient(saverId)) || (await this.blockedBetween(saverId, savedId))) {
        return;
      }
      await this.once(saverId, 'new_friend', async () => {
        await this.notifications.create(this.prisma, saverId, 'new_friend', {
          personName: saved.name,
          personUsername: saved.username,
          personId: savedId,
        });
      });
    });
  }

  async invited(inviteId: string) {
    const invite = await this.prisma.eventInvite.findUnique({ where: { id: inviteId } });
    if (!invite || invite.status !== 'sent') return;
    // A mute made after the invite was queued still holds; mutes stay silent (T10).
    if (await this.mutedInvites(invite.toUserId, invite.fromUserId)) return;
    const from = await this.personName(invite.fromUserId);
    const event = await this.loadUpcoming(invite.eventId);
    if (!event) return;
    await this.notify({
      userId: invite.toUserId,
      kind: 'invited',
      pref: 'invites',
      event,
      subjectKey: 'email.invited.subject',
      bodyKeys: [{ key: 'email.invited.body', vars: { name: from.name } }],
      withPlace: event.locationReveal === 'public',
      extra: {
        personName: from.name,
        personUsername: from.username,
        personId: invite.fromUserId,
      },
      aboutUserId: invite.fromUserId,
      inviteId: invite.id,
    });
  }

  /** FAN_OUT_PAGE; a test sets a smaller page. */
  communityEventPage = FAN_OUT_PAGE;
  recapPostedPage = FAN_OUT_PAGE;

  /**
   * New event from a community you follow: inbox and push, never email
   * (screen-inventory.md, 13). One page of members per message, in user id
   * order (F006). The next part is queued before this page is sent, so a
   * recipient who keeps failing holds up only this page. Every part keys its
   * deliveries on the first message's id (`origin`), so nobody hears twice
   * whichever part runs again. Every part re-reads the event, so the rest stop
   * once it is cancelled, removed or over. Outside a message (a test) everyone
   * is told at once.
   */
  async communityEvent(eventId: string, part?: { origin: string; after: string }) {
    // Re-read at delivery: the event may have been cancelled or made invite-only since.
    const event = await this.loadUpcoming(eventId);
    if (!event || !event.communityId || event.visibility === 'invite_link') return;
    const community = await this.prisma.community.findUnique({ where: { id: event.communityId } });
    if (!community || community.status !== 'active') return;
    const origin = part?.origin ?? currentMessageId();
    const members = origin
      ? await this.fanOutPage({
          origin,
          after: part?.after,
          size: this.communityEventPage,
          read: (range) => this.communityMembers(community.id, event.hostUserId, range),
          next: (after) => ({
            messageType: 'notifications.community_event_part',
            aggregateType: 'event',
            aggregateId: eventId,
            payload: { eventId, origin, after },
          }),
        })
      : await this.communityMembers(community.id, event.hostUserId);
    const send = () => this.tellMembers(event, community, members);
    await (origin ? withMessage(origin, send) : send());
  }

  /** Active members but the host, in user id order, after `after` and up to `upTo`. */
  private communityMembers(communityId: string, hostUserId: string, range: PageRange = {}) {
    return this.prisma.communityMember.findMany({
      where: {
        communityId,
        status: 'active',
        userId: {
          not: hostUserId,
          ...(range.after && { gt: range.after }),
          ...(range.upTo && { lte: range.upTo }),
        },
      },
      orderBy: { userId: 'asc' },
      ...(range.take && { take: range.take }),
    });
  }

  /**
   * This part's page, queueing the next part first when there are more. The
   * next part's id comes from where this one starts, not where it ends: run
   * again after a failure, with someone gone from the community since, this
   * part finds the next one it queued and ends where that one starts, so there
   * is one chain of parts and nobody falls between two pages.
   */
  private async fanOutPage<T extends { userId: string }>(o: {
    origin: string;
    after: string | undefined;
    size: number;
    /** The recipients in this range, in user id order. */
    read: (range: PageRange) => Promise<T[]>;
    /** The message for the part that starts after this user id. */
    next: (after: string) => NextPart;
  }): Promise<T[]> {
    const nextId = fanOutPartId(o.origin, o.after ?? o.origin);
    const queued = async () => {
      const row = await this.prisma.outboxMessage.findUnique({ where: { id: nextId } });
      return (row?.payload as NextPart['payload'] | undefined)?.after;
    };
    let upTo = await queued();
    if (!upTo) {
      const page = await o.read({ after: o.after, take: o.size });
      const last = page.at(-1);
      if (!last || page.length < o.size) return page;
      const { count } = await this.prisma.outboxMessage.createMany({
        data: [{ id: nextId, ...o.next(last.userId) }],
        skipDuplicates: true,
      });
      if (count === 1) return page;
      // Queued by another run of this part in between: end where it starts.
      upTo = (await queued()) ?? last.userId;
    }
    return o.read({ after: o.after, upTo });
  }

  private tellMembers(
    event: EventRow,
    community: { name: string; slug: string },
    members: { userId: string }[],
  ) {
    return this.each(members, (m) =>
      this.notify({
        userId: m.userId,
        kind: 'community_event',
        pref: 'community_events',
        event,
        subjectKey: 'email.communityEvent.subject',
        bodyKeys: [{ key: 'email.communityEvent.body', vars: { community: community.name } }],
        withPlace: false,
        extra: { communitySlug: community.slug, communityName: community.name },
        pushOnly: true,
        // Members who blocked the host, or whom the host blocked, don't hear about it.
        aboutUserId: event.hostUserId,
      }),
    );
  }

  async communityRequested(communityId: string, userId: string) {
    const community = await this.prisma.community.findUnique({ where: { id: communityId } });
    if (!community) return;
    // Re-read at delivery: a request withdrawn or answered since tells nobody.
    const request = await this.prisma.communityMember.findUnique({
      where: { communityId_userId: { communityId, userId } },
    });
    if (request?.status !== 'pending') return;
    const who = await this.personName(userId);
    const hosts = await this.prisma.communityMember.findMany({
      where: { communityId, status: 'active', role: { in: ['owner', 'host'] } },
    });
    await this.each(hosts, async (h) => {
      if (
        await this.requestToldToday(h.userId, 'community_request', userId, {
          communitySlug: community.slug,
        })
      ) {
        return;
      }
      await this.notifyPlain({
        userId: h.userId,
        kind: 'community_request',
        pref: 'join_requests',
        payload: {
          personName: who.name,
          personUsername: who.username,
          personId: userId,
          communitySlug: community.slug,
          communityName: community.name,
        },
        subjectKey: 'email.communityRequest.subject',
        bodyKey: 'email.communityRequest.body',
        vars: { name: who.name, community: community.name },
        link: { path: `/c/${community.slug}/members`, labelKey: 'email.viewCommunity' },
        aboutUserId: userId,
      });
    });
  }

  async communityApproved(communityId: string, userId: string) {
    const community = await this.prisma.community.findUnique({ where: { id: communityId } });
    if (!community) return;
    await this.notifyPlain({
      userId,
      kind: 'community_approved',
      pref: 'request_results',
      payload: { communitySlug: community.slug, communityName: community.name },
      subjectKey: 'email.communityApproved.subject',
      bodyKey: 'email.communityApproved.body',
      vars: { community: community.name },
      link: { path: `/c/${community.slug}`, labelKey: 'email.viewCommunity' },
    });
  }

  /** After an event: "Would you go again?" and "Save people you met" (screens 4.13, 7.2). */
  async afterEvent(eventId: string) {
    const event = await this.loadEvent(eventId);
    if (!event || event.removedAt) return;
    const attendees = await this.prisma.participation.findMany({
      where: { eventId, status: 'attended' },
    });
    await this.each(attendees, (a) =>
      this.notify({
        userId: a.userId,
        kind: 'after_event',
        pref: 'after_event',
        event,
        subjectKey: 'email.afterEvent.subject',
        bodyKeys: [{ key: 'email.afterEvent.body' }],
        withPlace: false,
        pushOnly: true,
      }),
    );
  }

  /**
   * A recap photo passed its check (ADR 0050): the hosts and the people who were
   * there hear it in the inbox only, at most once per event in 24 hours, and only
   * those who can see this photo now (RecapAccess.viewerOf, which applies the
   * strict wasThere rule with the payment state, blocks, suspensions and the
   * gallery switch). Nothing goes out about a removed event. One page of people
   * per message, as for a community event (F006): each part reads the photo and
   * the event again, so the rest stop once it is taken down.
   */
  async recapPosted(recapId: string, part?: { origin: string; after: string }) {
    const r = await this.prisma.recap.findUnique({
      where: { id: recapId },
      include: { media: { select: { moderationStatus: true } } },
    });
    if (!r || recapState(r, r.media) !== 'visible') return;
    const event = await this.loadEvent(r.eventId);
    if (!event || event.removedAt) return;
    const read = (range: PageRange = {}) => this.recapPeople(event, r.uploaderId, range);
    const origin = part?.origin ?? currentMessageId();
    const people = origin
      ? await this.fanOutPage({
          origin,
          after: part?.after,
          size: this.recapPostedPage,
          read,
          next: (after) => ({
            messageType: 'notifications.recap_posted_part',
            aggregateType: 'recap',
            aggregateId: recapId,
            payload: { recapId, origin, after },
          }),
        })
      : await read();
    const send = () => this.tellRecapPeople(r, event, people);
    await (origin ? withMessage(origin, send) : send());
  }

  /** The hosts and everyone on the list but the uploader, in user id order. */
  private async recapPeople(event: EventRow, uploaderId: string, range: PageRange) {
    const guests = await this.prisma.participation.findMany({
      where: { eventId: event.id, status: { in: ['going', 'attended'] } },
      select: { userId: true },
    });
    const ids = new Set([
      event.hostUserId,
      ...event.cohosts.map((c) => c.userId),
      ...guests.map((g) => g.userId),
    ]);
    return [...ids]
      .filter(
        (id) =>
          id !== uploaderId &&
          (!range.after || id > range.after) &&
          (!range.upTo || id <= range.upTo),
      )
      .sort()
      .slice(0, range.take)
      .map((userId) => ({ userId }));
  }

  private tellRecapPeople(
    r: Parameters<RecapAccess['viewerOf']>[0],
    event: EventRow,
    people: { userId: string }[],
  ) {
    const since = new Date(Date.now() - 86_400_000);
    return this.each(people, async ({ userId }) => {
      const viewer = await this.recaps.viewerOf(r, userId);
      if (viewer !== 'host' && viewer !== 'guest') return;
      await this.notify({
        // One a day per person and event, counted under a lock on both, so two
        // messages handled at once can't both find none (a repeat of this message
        // is skipped by `once`).
        gate: async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`recap-photos:${userId}:${event.id}`}, 0))`;
          const recent = await tx.notification.count({
            where: {
              userId,
              kind: 'recap_photos',
              createdAt: { gte: since },
              payload: { path: ['eventId'], equals: event.id },
            },
          });
          return recent === 0;
        },
        userId,
        kind: 'recap_photos',
        pref: 'after_event',
        event,
        subjectKey: 'inbox.recapPhotos',
        bodyKeys: [],
        withPlace: false,
        extra: { eventId: event.id },
        inboxOnly: true,
      });
    });
  }

  /** Someone else took a recap photo down: its uploader hears that, never who asked. */
  async recapRemoved(recapId: string, reason: RecapRemovedNotice) {
    const r = await this.prisma.recap.findUnique({ where: { id: recapId } });
    // Put back since, or purged: nothing to say.
    if (!r || !r.removedAt || r.removedReason !== reason) return;
    const event = await this.loadEvent(r.eventId);
    if (!event || event.removedAt) return;
    await this.notify({
      userId: r.uploaderId,
      kind: 'recap_removed',
      pref: 'always',
      event,
      subjectKey: 'inbox.recapRemovedHost',
      bodyKeys: [],
      withPlace: false,
      extra: { eventId: event.id, reason },
      inboxOnly: true,
    });
  }

  async warning(userId: string) {
    await this.notifyPlain({
      userId,
      kind: 'warning',
      pref: 'always',
      payload: {},
      subjectKey: 'email.warning.subject',
      bodyKey: 'email.warning.body',
      vars: {},
      link: { path: '/help/guidelines', labelKey: 'email.viewGuidelines' },
    });
  }

  /**
   * A copy of someone's data is ready (ADR 0051). The email and the push link to the
   * page, which needs sign-in; never to the file. Nothing for a copy that is no
   * longer ready, or for an account that is no longer active.
   */
  async dataExportReady(exportId: string) {
    const row = await this.prisma.dataExport.findUnique({
      where: { id: exportId },
      select: {
        userId: true,
        status: true,
        expiresAt: true,
        user: { select: { homeCity: { select: { timezone: true } } } },
      },
    });
    if (!row || row.status !== 'ready' || !row.expiresAt) return;
    const date = formatInZone(row.expiresAt, row.user.homeCity?.timezone ?? 'America/Edmonton', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
    await this.notifyPlain({
      userId: row.userId,
      kind: 'data_export_ready',
      pref: 'always',
      payload: {},
      subjectKey: 'email.dataExportReady.subject',
      bodyKey: 'email.dataExportReady.body',
      extraKeys: ['email.dataExportReady.notYou'],
      footerKey: 'email.dataRightsFooter',
      vars: { date },
      link: { path: '/you/settings/your-data', labelKey: 'email.dataExportReady.link' },
    });
  }

  /** Operators hear about every report by email, so nothing waits on someone opening the console. */
  async reportFiled(reportId: string) {
    const report = await this.prisma.report.findUnique({ where: { id: reportId } });
    if (!report || !this.env.OPS_EMAIL) return;
    await this.email.send(
      plainEmail({
        to: this.env.OPS_EMAIL,
        subject: t('email.reportFiled.subject', {
          reason: report.reason,
          target: report.targetType,
        }),
        paragraphs: [
          t('email.reportFiled.body', { reason: report.reason, target: report.targetType }),
          ...(report.details ? [report.details] : []),
        ],
        link: { label: t('email.viewQueue'), url: this.url('/admin') },
        settingsUrl: this.url('/admin'),
      }),
    );
  }

  /**
   * A venue's answer, or the end of a request, to the event's host (ADR 0049).
   * Once per message, and email and push follow the host's event-change setting.
   * Opens the manage page, where the venue section is.
   */
  async venueBooking(bookingId: string, notice: VenueHostNotice) {
    const b = await this.prisma.vendorBooking.findUnique({
      where: { id: bookingId },
      include: { vendor: true, event: true },
    });
    if (!b) return;
    const { event } = b;
    const host = await this.activeRecipient(event.hostUserId);
    if (!host) return;
    // Staff removed the event: none of its text goes out (ADR 0056).
    const removed = !!event.removedAt;
    const title = removed ? t('venueEmail.anEvent') : event.title;
    const vars = { venue: b.vendor.name, title };
    // The manage page shows nothing for a removed event, so no link goes to it.
    const path = removed ? '/plans' : `/e/${event.slug}/manage`;
    await this.once(host.id, 'venue_booking', async () => {
      await this.notifications.create(this.prisma, host.id, 'venue_booking', {
        eventSlug: event.slug,
        ...(removed ? { eventId: event.id } : { eventTitle: event.title }),
        startsAt: event.startsAt.toISOString(),
        venueName: b.vendor.name,
        venueNotice: notice,
      });
    });
    if (!(await this.wants(host.id, 'event_changes'))) return;
    // Each step has its own key, as in notify(): an email that fails is sent
    // again on the retry without repeating the inbox item or the push.
    await this.once(host.id, 'venue_booking:push', async () => {
      await this.push.send(
        host.id,
        removed || (await eventHasSensitiveTag(this.prisma, event.id))
          ? genericEventPush(path)
          : { title: t('venueNotice.subject', vars), body: t(`venueNotice.${notice}`, vars), path },
      );
    });
    await this.once(host.id, 'venue_booking:email', async () => {
      await this.email.send(
        removed
          ? plainEmail({
              to: host.email,
              subject: t('venueNotice.subject', vars),
              paragraphs: [t(`venueNotice.${notice}`, vars)],
              settingsUrl: this.url('/you/settings'),
            })
          : eventEmail({
              to: host.email,
              subjectKey: 'venueNotice.subject',
              bodyKeys: [{ key: `venueNotice.${notice}`, vars }],
              event: {
                title,
                startsAt: event.startsAt,
                timezone: event.timezone,
                url: this.url(path),
              },
              settingsUrl: this.url('/you/settings'),
            }),
      );
    });
  }
}
