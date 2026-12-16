import { Inject, Injectable } from '@nestjs/common';
import type { MessageKey } from '@outpost/i18n';
import { buildIcs } from '../common/ics.js';
import { ENV, type Env } from '../config/env.js';
import { EMAIL_SENDER, type Email, type EmailSender } from '../notifications/email.js';
import type { OutboxMessages } from '../outbox/messages.js';
import { eventEmail, formatWhen, plainEmail } from '../notifications/email-templates.js';
import { PUSH_SENDER, type PushSender } from '../notifications/push.js';
import { eventHasSensitiveTag, genericEventPush } from '../notifications/push-text.js';
import { t } from '@outpost/i18n';
import {
  NotificationsService,
  type NotificationKind,
} from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PrivatePlaces } from '../events/private-place.js';
import { currentMessageId } from './message-context.js';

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
} as const;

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
   * Whether this is the first time this message reaches this person this way.
   * A message handled again after failing part way through would otherwise
   * notify everyone before the failure a second time (security review WRK-3).
   * The key is recorded before sending, so after a crash between the two a
   * notice is skipped rather than repeated.
   */
  /**
   * Sends one notice at most once per message (see firstDelivery). If sending
   * fails (an email service error, say), the key is released so the retry
   * sends it: a receipt such as "You're in" must not be lost. That recipient
   * may then get the inbox item or push twice; everyone before them doesn't.
   */
  private async once(userId: string, kind: string, send: () => Promise<void>): Promise<void> {
    if (!(await this.firstDelivery(userId, kind))) return;
    try {
      await send();
    } catch (error) {
      const messageId = currentMessageId();
      if (messageId) {
        await this.prisma.notificationDelivery.deleteMany({ where: { messageId, userId, kind } });
      }
      throw error;
    }
  }

  private async firstDelivery(userId: string, kind: string): Promise<boolean> {
    const messageId = currentMessageId();
    if (!messageId) return true;
    const { count } = await this.prisma.notificationDelivery.createMany({
      data: [{ messageId, userId, kind }],
      skipDuplicates: true,
    });
    return count === 1;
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

  private async wants(userId: string, pref: Pref) {
    if (pref === 'always') return true;
    const s = await this.prisma.userSettings.findUnique({ where: { userId } });
    return (s?.notificationPrefs as Record<string, boolean> | undefined)?.[pref] !== false;
  }

  /**
   * The place for an email or calendar file, only when this recipient may have it.
   * A private address is read (decrypted) only here, and only for `withPlace`.
   */
  private async placeText(event: EventRow, withPlace: boolean): Promise<string | undefined> {
    if (!withPlace) return undefined;
    if (event.venue) return `${event.venue.name}, ${event.venue.address}`;
    return (await this.privatePlaces.address(event.id)) ?? undefined;
  }

  private ics(event: EventRow, opts: { place: string | undefined; cancelled?: boolean }) {
    return {
      filename: 'event.ics',
      contentType: 'text/calendar; method=' + (opts.cancelled ? 'CANCEL' : 'PUBLISH'),
      content: buildIcs({
        uid: `${event.id}@outpost`,
        title: event.title,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        location: opts.place,
        url: this.url(`/e/${event.slug}`),
        sequence: Math.floor(event.updatedAt.getTime() / 1000),
        cancelled: opts.cancelled,
      }),
    };
  }

  private async notify(opts: {
    userId: string;
    kind?: NotificationKind;
    pref: Pref;
    event: EventRow;
    subjectKey: MessageKey;
    bodyKeys: { key: MessageKey; vars?: Record<string, string> }[];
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
    };
    /** Inbox and push, no email (community posts, after-event prompts). */
    pushOnly?: boolean;
    /** The person this is about, if any: nothing is sent across a block. */
    aboutUserId?: string;
  }) {
    const { event } = opts;
    const user = await this.activeRecipient(opts.userId);
    if (!user) return;
    if (opts.aboutUserId && (await this.blockedBetween(opts.userId, opts.aboutUserId))) return;
    await this.once(opts.userId, opts.kind ?? opts.subjectKey, async () => {
      if (opts.kind) {
        await this.notifications.create(this.prisma, opts.userId, opts.kind, {
          eventSlug: event.slug,
          eventTitle: event.title,
          startsAt: event.startsAt.toISOString(),
          ...opts.extra,
        });
      }
      if (!(await this.wants(opts.userId, opts.pref))) return;
      const vars = { title: event.title, ...opts.bodyKeys[0]?.vars };
      const path = `/e/${event.slug}`;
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
      if (opts.pushOnly) return;
      const place = await this.placeText(event, opts.withPlace);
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
            url: this.url(`/e/${event.slug}`),
          },
          settingsUrl: this.url('/you/settings'),
          attachments: opts.attachIcs
            ? [this.ics(event, { place, cancelled: opts.attachIcs === 'cancel' })]
            : undefined,
        }),
      );
    });
  }

  private placeVisibleTo(event: EventRow, status: string) {
    return event.locationReveal === 'public' || status === 'going';
  }

  async participationRequested(participationId: string) {
    const p = await this.prisma.participation.findUnique({
      where: { id: participationId },
      include: { user: { include: { profile: true } } },
    });
    if (!p || p.status !== 'requested') return;
    const event = await this.loadEvent(p.eventId);
    if (!event) return;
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
    const event = await this.loadEvent(p.eventId);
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
    const event = await this.loadEvent(p.eventId);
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
    const people = await this.prisma.participation.findMany({
      where: { eventId, status: { in: ['going', 'requested'] } },
    });
    for (const p of people) {
      await this.notify({
        userId: p.userId,
        kind: 'event_cancelled',
        pref: 'event_changes',
        event,
        subjectKey: 'email.eventCancelled.subject',
        bodyKeys: [
          { key: 'email.eventCancelled.body' },
          ...(event.cancelReason
            ? [
                {
                  key: 'email.eventCancelled.reason' as const,
                  vars: { reason: event.cancelReason },
                },
              ]
            : []),
        ],
        withPlace: this.placeVisibleTo(event, p.status),
        attachIcs: p.status === 'going' ? 'cancel' : undefined,
      });
    }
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
    for (const userId of notice.hosts) {
      await this.notifyPlain({
        ...base,
        userId,
        pref: 'always',
        subjectKey: 'email.eventRemoved.hostSubject',
        bodyKey: 'email.eventRemoved.hostBody',
        vars: { when: when(notice.startsAt) },
      });
    }
    for (const g of notice.guests) {
      const upcoming = g.upcoming.length > 0;
      await this.notifyPlain({
        ...base,
        userId: g.userId,
        pref: 'event_changes',
        subjectKey: 'email.eventRemoved.guestSubject',
        bodyKey: upcoming ? 'email.eventRemoved.guestBody' : 'email.eventRemoved.guestPastBody',
        vars: upcoming
          ? { dates: g.upcoming.map((d) => when(d.startsAt)).join('; ') }
          : { when: when(g.lastPast ?? notice.startsAt) },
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
    }
  }

  async eventChanged(eventId: string) {
    const event = await this.loadEvent(eventId);
    if (!event) return;
    const going = await this.prisma.participation.findMany({ where: { eventId, status: 'going' } });
    for (const p of going) {
      await this.notify({
        userId: p.userId,
        kind: 'event_changed',
        pref: 'event_changes',
        event,
        subjectKey: 'email.eventChanged.subject',
        bodyKeys: [{ key: 'email.eventChanged.body' }],
        withPlace: true,
        attachIcs: 'publish',
      });
    }
  }

  async reminder(eventId: string, when: '24h' | '2h') {
    const event = await this.loadEvent(eventId);
    if (!event) return;
    if (!['open', 'confirmed'].includes(event.status)) return;
    const going = await this.prisma.participation.findMany({ where: { eventId, status: 'going' } });
    const key = when === '24h' ? 'reminder24h' : 'reminder2h';
    for (const p of going) {
      await this.notify({
        userId: p.userId,
        kind: 'reminder',
        pref: 'reminders',
        event,
        subjectKey: `email.${key}.subject`,
        bodyKeys: [{ key: `email.${key}.body` }],
        withPlace: true,
        extra: { when },
      });
    }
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
  }) {
    const user = await this.activeRecipient(opts.userId);
    if (!user) return;
    if (opts.aboutUserId && (await this.blockedBetween(opts.userId, opts.aboutUserId))) return;
    await this.once(opts.userId, opts.kind, async () => {
      await this.notifications.create(this.prisma, opts.userId, opts.kind, opts.payload);
      if (!(await this.wants(opts.userId, opts.pref))) return;
      await this.push.send(opts.userId, {
        title: t(opts.subjectKey, opts.vars),
        body: t(opts.bodyKey, opts.vars),
        path: opts.link.path,
      });
      if (opts.email === false) return;
      await this.email.send(
        plainEmail({
          to: user.email,
          subject: t(opts.subjectKey, opts.vars),
          paragraphs: [t(opts.bodyKey, opts.vars)],
          link: { label: t(opts.link.labelKey), url: this.url(opts.link.path) },
          settingsUrl: this.url('/you/settings'),
          attachments: opts.attachments,
        }),
      );
    });
  }

  private async personName(userId: string) {
    const p = await this.prisma.profile.findUnique({ where: { userId } });
    return { name: p?.displayName ?? '', username: p?.username ?? '' };
  }

  /**
   * Whether this person was already told about the other one this way. Saving,
   * unsaving and saving again would otherwise notify a stranger every time
   * (T11, API-7): each kind goes out once per pair.
   */
  private async alreadyTold(userId: string, kind: NotificationKind, aboutUsername: string) {
    if (!aboutUsername) return false;
    const n = await this.prisma.notification.count({
      where: { userId, kind, payload: { path: ['personUsername'], equals: aboutUsername } },
    });
    return n > 0;
  }

  /** "Sam saved you" (a friend request), or "You and Sam are now friends". */
  async personSaved(saverId: string, savedId: string, friends: boolean) {
    const saver = await this.personName(saverId);
    if (await this.alreadyTold(savedId, friends ? 'new_friend' : 'saved_you', saver.username)) {
      return;
    }
    await this.notifyPlain({
      userId: savedId,
      kind: friends ? 'new_friend' : 'saved_you',
      pref: 'social',
      payload: { personName: saver.name, personUsername: saver.username, personId: saverId },
      subjectKey: friends ? 'email.newFriend.subject' : 'email.savedYou.subject',
      bodyKey: friends ? 'email.newFriend.body' : 'email.savedYou.body',
      vars: { name: saver.name },
      link: { path: `/u/${saver.username}`, labelKey: 'email.viewProfile' },
      aboutUserId: saverId,
    });
    if (
      friends &&
      (await this.activeRecipient(saverId)) &&
      !(await this.blockedBetween(saverId, savedId)) &&
      (await this.firstDelivery(saverId, 'new_friend'))
    ) {
      const saved = await this.personName(savedId);
      await this.notifications.create(this.prisma, saverId, 'new_friend', {
        personName: saved.name,
        personUsername: saved.username,
        personId: savedId,
      });
    }
  }

  async invited(inviteId: string) {
    const invite = await this.prisma.eventInvite.findUnique({ where: { id: inviteId } });
    if (!invite || invite.status !== 'sent') return;
    // A mute made after the invite was queued still holds; mutes stay silent (T10).
    if (await this.mutedInvites(invite.toUserId, invite.fromUserId)) return;
    const from = await this.personName(invite.fromUserId);
    const event = await this.loadEvent(invite.eventId);
    if (!event) return;
    if (!['open', 'confirmed'].includes(event.status)) return;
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
    });
  }

  /** New event from a community you follow: inbox and push, never email (screen-inventory.md, 13). */
  async communityEvent(eventId: string) {
    const event = await this.loadEvent(eventId);
    if (!event) return;
    // Re-read at delivery: the event may have been cancelled or made invite-only since.
    if (
      !event.communityId ||
      !['open', 'confirmed'].includes(event.status) ||
      event.visibility === 'invite_link'
    ) {
      return;
    }
    const community = await this.prisma.community.findUnique({ where: { id: event.communityId } });
    if (!community || community.status !== 'active') return;
    const members = await this.prisma.communityMember.findMany({
      where: { communityId: community.id, status: 'active', userId: { not: event.hostUserId } },
    });
    for (const m of members) {
      await this.notify({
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
      });
    }
  }

  async communityRequested(communityId: string, userId: string) {
    const community = await this.prisma.community.findUnique({ where: { id: communityId } });
    if (!community) return;
    const who = await this.personName(userId);
    const hosts = await this.prisma.communityMember.findMany({
      where: { communityId, status: 'active', role: { in: ['owner', 'host'] } },
    });
    for (const h of hosts) {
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
    }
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
    if (!event) return;
    const attendees = await this.prisma.participation.findMany({
      where: { eventId, status: 'attended' },
    });
    for (const a of attendees) {
      await this.notify({
        userId: a.userId,
        kind: 'after_event',
        pref: 'after_event',
        event,
        subjectKey: 'email.afterEvent.subject',
        bodyKeys: [{ key: 'email.afterEvent.body' }],
        withPlace: false,
        pushOnly: true,
      });
    }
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
}
