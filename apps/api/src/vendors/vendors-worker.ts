import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { t } from '@outpost/i18n';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import { EMAIL_SENDER, type EmailSender } from '../notifications/email.js';
import { plainEmail } from '../notifications/email-templates.js';
import type { OutboxMessages, VenueFlagKind, VenueHostNotice } from '../outbox/messages.js';
import { JOB_EARLY_MS } from '../payments/payment-jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { currentMessageId } from '../worker/message-context.js';
import { NewerWorkerNeeded } from '../worker/newer-worker.js';
import { Notifier } from '../worker/notifier.js';
import { goNoGoFor, nudgeAt, stillSendable } from './booking-rules.js';
import { connectorFor } from './connectors/registry.js';
import type { BookingRef, VenueNotice } from './connectors/types.js';
import { dayShort, longWhen, requestText, shownTitle, titleHash } from './request-text.js';
import { VendorBookings } from './vendor-bookings.js';
import { venueEmail } from './vendor-email.js';
import {
  isVendorJob,
  RENAME_WINDOW_MS,
  RENAMES_PER_DAY,
  RENAMES_PER_DAY_HOST_VENUE,
  VendorJobs,
  windowFreesAt,
  type VendorJobPayload,
} from './vendor-jobs.js';
import { hashToken, VendorLinks } from './vendor-links.js';

type Handlers = {
  [
    T in
      | 'vendors.send_request'
      | 'vendors.send_notice'
      | 'vendors.job_due'
      | 'notifications.venue_booking'
      | 'notifications.venue_flagged'
  ]: (payload: OutboxMessages[T]) => Promise<unknown>;
};

/** Which booking states each venue notice may still go out in (re-checked right before sending). */
const NOTICE_FITS: Record<
  VenueNotice,
  (b: { status: string; endedReason: string | null }) => boolean
> = {
  reminder: (b) => b.status === 'requested',
  go: (b) => b.status === 'confirmed',
  count: (b) => b.status === 'confirmed',
  renamed: (b) => b.status === 'held' || b.status === 'confirmed',
  receipt_yes: (b) => b.status === 'held' || b.status === 'confirmed',
  receipt_no: (b) => b.status === 'declined',
  receipt_withdrawn: (b) => b.status === 'cancelled_by_venue',
  cancelled: (b) => b.status === 'cancelled',
  lapsed: (b) => b.status === 'cancelled' && b.endedReason === 'changed_too_late',
};

/**
 * The `vendor_emails` kind for a rename, which can happen more than once in a
 * revision: `rn:<message>:<title>`, each a short sha256. The message part makes a
 * redelivery send nothing; the title part lets a later message skip a title the
 * venue was just sent. Hashes only, so no title is stored twice.
 */
function renameKind(title: string): string {
  const short = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
  return `rn:${short(currentMessageId() ?? title)}:${short(title)}`;
}

/**
 * The worker side of venue requests: every `vendors.*` message and the two host
 * notices. Each handler re-reads the booking and does nothing if its status,
 * revision or time no longer fits. Connectors run only here.
 */
@Injectable()
export class VendorsWorker {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: VendorBookings,
    private readonly links: VendorLinks,
    private readonly jobs: VendorJobs,
    private readonly notifier: Notifier,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(ENV) private readonly env: Env,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(VendorsWorker.name);
  }

  /** Spread into the dispatcher's map. */
  handlers(): Handlers {
    return {
      'vendors.send_request': (p) => this.run(p, (c, b) => c.placeHold(b)),
      'vendors.send_notice': (p) =>
        this.run(p, (c, b) =>
          p.notice === 'go'
            ? c.confirmBooking(b, { people: 0 })
            : p.notice === 'cancelled' || p.notice === 'lapsed'
              ? c.cancel(b, p.notice)
              : c.notify!(b, p.notice),
        ),
      'vendors.job_due': ({ jobId }) => this.jobDue(jobId),
      'notifications.venue_booking': ({ bookingId, notice }) => this.hostNotice(bookingId, notice),
      'notifications.venue_flagged': ({ bookingId, kind }) => this.flagged(bookingId, kind),
    };
  }

  private async run(
    ref: BookingRef,
    fn: (c: NonNullable<ReturnType<typeof connectorFor>>, b: BookingRef) => Promise<unknown>,
  ) {
    const b = await this.prisma.vendorBooking.findUnique({ where: { id: ref.bookingId } });
    if (!b) return;
    const connector = connectorFor(b.connectorKey, {
      sendRequest: (r) => this.sendRequest(r),
      sendNotice: (r, n) => this.sendNotice(r, n),
    });
    if (!connector) {
      this.logger.error(
        { bookingId: b.id, connectorKey: b.connectorKey },
        'Unknown vendor connector',
      );
      return;
    }
    await fn(connector, { bookingId: ref.bookingId, revision: ref.revision });
  }

  async jobDue(jobId: string) {
    const job = await this.prisma.scheduledJob.findUnique({ where: { id: jobId } });
    if (!job || !isVendorJob(job.kind)) return;
    if (
      job.status === 'cancelled' ||
      (job.status === 'scheduled' && job.runAt.getTime() > Date.now() + JOB_EARLY_MS)
    ) {
      return;
    }
    const { bookingId, revision } = job.payload as unknown as VendorJobPayload;
    const ref = { bookingId, revision };
    switch (job.kind) {
      case 'vendor_send_request':
        return this.run(ref, (c, b) => c.placeHold(b));
      case 'vendor_request_nudge':
        return this.sendNotice(ref, 'reminder');
      case 'vendor_count':
        return this.sendNotice(ref, 'count');
      case 'vendor_rename':
        return this.run(ref, (c, b) => c.notify!(b, 'renamed'));
      case 'vendor_request_expire':
        return this.expire(bookingId);
      default:
        // A kind added by a newer build (F005): left on the queue for a worker on it.
        throw new NewerWorkerNeeded(`vendor job kind ${job.kind as string}`);
    }
  }

  /** Ends a request still unanswered at its deadline (the job, or the hourly sweep). */
  async expire(bookingId: string, now = new Date()) {
    const ref = await this.prisma.vendorBooking.findUnique({
      where: { id: bookingId },
      select: { eventId: true },
    });
    if (!ref) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${ref.eventId}::uuid FOR UPDATE`;
      const b = await this.bookings.lockBooking(tx, bookingId);
      if (b) await this.bookings.apply(tx, b, { kind: 'expire' }, now);
    });
  }

  private url(path: string) {
    return new URL(path, this.env.APP_URL).toString();
  }

  /** Sending a request (the spec's four steps). A crash between 2 and 3 can send twice; both links work until the first answer. */
  async sendRequest(ref: BookingRef, now = new Date()) {
    const prepared = await this.prisma.$transaction(async (tx) => {
      const head = await tx.vendorBooking.findUnique({ where: { id: ref.bookingId } });
      if (!head) return null;
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${head.eventId}::uuid FOR UPDATE`;
      const b = await this.bookings.lockBooking(tx, ref.bookingId);
      if (
        !b ||
        b.status !== 'requested' ||
        b.revision !== ref.revision ||
        b.sentAt ||
        b.askAt.getTime() > now.getTime() + JOB_EARLY_MS ||
        !(await this.bookings.contactUsable(tx, b.vendor))
      ) {
        return null;
      }
      // The checks a first ask makes, again at sending: the vendor may have been
      // paused, or the host muted, during the wait. A neutral ending, as for a re-ask.
      if (b.vendor.status !== 'active' || !(await this.bookings.hostMayAskAgain(tx, b))) {
        await this.bookings.apply(
          tx,
          b,
          { kind: 'end', reason: 'not_asked', tellVenue: false, hostNotice: 'not_asked' },
          now,
        );
        return null;
      }
      // Too close to the deadline: left to expire as `not_sent`.
      if (!stillSendable(b.respondBy, now)) return null;
      const event = await tx.event.findUniqueOrThrow({
        where: { id: b.eventId },
        include: { host: { include: { profile: true } }, cohosts: true },
      });
      const token = await this.links.mint(tx, b, 'answer', b.respondBy, b.vendor.contactEmail!);
      const hostName = event.host.profile?.displayName ?? '';
      const text = requestText({
        venueName: b.vendor.name,
        hostName,
        eventTitle: b.eventTitle,
        startsAt: b.startsAt,
        endsAt: b.endsAt,
        timezone: event.timezone,
        partyMin: b.partyMin,
        partyMax: b.partyMax,
        peopleSoFar: event.committedCount + 1 + event.cohosts.length,
        hostNote: b.hostNote,
        hostEmail: b.shareHostEmail ? event.host.email : null,
        respondBy: b.respondBy,
        goNoGoAt: goNoGoFor(event),
        revision: b.revision,
      });
      const page = this.url(`/venue/answer/${token}`);
      return {
        b,
        token,
        email: venueEmail({
          to: b.vendor.contactEmail!,
          subject: text.subject,
          paragraphs: text.body,
          buttons: [
            { label: t('venueEmail.yes'), url: `${page}?a=yes` },
            { label: t('venueEmail.no'), url: `${page}?a=no` },
          ],
          tail: text.tail,
          venueName: b.vendor.name,
          footerUrl: page,
        }),
      };
    });
    if (!prepared) return;
    try {
      await this.email.send(prepared.email);
    } catch (error) {
      await this.prisma.vendorBooking.updateMany({
        where: { id: ref.bookingId, revision: ref.revision, sentAt: null },
        data: { sendFailedAt: now },
      });
      throw error;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.vendorEmail.createMany({
        data: [{ bookingId: ref.bookingId, revision: ref.revision, kind: 'request' }],
        skipDuplicates: true,
      });
      const head = await tx.vendorBooking.findUnique({ where: { id: ref.bookingId } });
      if (!head) return;
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${head.eventId}::uuid FOR UPDATE`;
      const b = await this.bookings.lockBooking(tx, ref.bookingId);
      // Moved on meanwhile: only the email row is written. A re-ask before the first
      // send keeps the revision, so the ask time and the link tell it apart: the
      // link just sent is revoked and the re-ask's own send must still go out.
      const sentLink = await tx.vendorBookingLink.findUnique({
        where: { tokenHash: hashToken(prepared.token) },
      });
      if (
        !b ||
        b.status !== 'requested' ||
        b.revision !== ref.revision ||
        b.sentAt ||
        b.askAt.getTime() !== prepared.b.askAt.getTime() ||
        !sentLink ||
        sentLink.revokedAt
      ) {
        return;
      }
      const after = await tx.vendorBooking.update({
        where: { id: b.id },
        data: { sentAt: now, sendFailedAt: null, toldTitleHash: titleHash(prepared.b.eventTitle) },
      });
      const nudge = nudgeAt(now, b.respondBy);
      if (nudge) await this.jobs.schedule(tx, 'vendor_request_nudge', after, nudge);
      await this.jobs.schedule(
        tx,
        'vendor_request_expire',
        after,
        new Date(b.respondBy.getTime() + JOB_EARLY_MS),
      );
    });
  }

  /** One notice per booking, revision and kind; nothing to an opted-out address. */
  async sendNotice(ref: BookingRef, notice: VenueNotice, now = new Date()) {
    if (notice === 'renamed') return this.sendRename(ref, now);
    const prepared = await this.prisma.$transaction(async (tx: Tx) => {
      const b = await tx.vendorBooking.findUnique({
        where: { id: ref.bookingId },
        include: {
          vendor: true,
          event: { include: { host: { include: { profile: true } }, cohosts: true } },
        },
      });
      if (!b || b.revision !== ref.revision || !NOTICE_FITS[notice](b)) return null;
      const kind: string = notice;
      const sent = await tx.vendorEmail.findUnique({
        where: { bookingId_revision_kind: { bookingId: b.id, revision: b.revision, kind } },
      });
      if (sent || !(await this.bookings.contactUsable(tx, b.vendor))) return null;
      // A paused vendor's address said it may not be the venue: nothing that names
      // the event or the host goes to it until staff check the contact.
      if ((notice === 'go' || notice === 'count') && b.vendor.status !== 'active') return null;
      if (notice === 'reminder' && (!b.sentAt || !stillSendable(b.respondBy, now))) return null;
      // A cancel only goes to a venue that was ever sent a link.
      if (
        (notice === 'cancelled' || notice === 'lapsed') &&
        !(await this.links.everMinted(tx, b.id))
      ) {
        return null;
      }
      const tz = b.event.timezone;
      const day = dayShort(b.startsAt, tz);
      const host = b.event.host.profile?.displayName ?? '';
      const count = b.event.committedCount + 1 + b.event.cohosts.length;
      const goNoGo = b.event.goNoGoAt ? longWhen(b.event.goNoGoAt, tz) : '';
      let footerToken: string;
      let withdrawUrl: string | null = null;
      const sentTo = b.vendor.contactEmail!;
      if (notice === 'reminder') {
        footerToken = await this.links.mint(tx, b, 'answer', b.respondBy, sentTo);
      } else if (['receipt_yes', 'go', 'renamed', 'count'].includes(notice)) {
        footerToken = await this.links.mint(tx, b, 'withdraw', b.startsAt, sentTo);
        withdrawUrl = this.url(`/venue/answer/${footerToken}`);
      } else {
        // For the "Something wrong?" choices only: already expired.
        footerToken = await this.links.mint(tx, b, 'withdraw', now, sentTo);
      }
      const page = this.url(`/venue/answer/${footerToken}`);
      const withdraw = withdrawUrl ? [t('venueEmail.withdrawLink', { url: withdrawUrl })] : [];
      let subject: string;
      let paragraphs: string[];
      let buttons: { label: string; url: string }[] | undefined;
      let tail: string[] | undefined;
      switch (notice) {
        case 'reminder': {
          const text = requestText({
            venueName: b.vendor.name,
            hostName: host,
            eventTitle: b.eventTitle,
            startsAt: b.startsAt,
            endsAt: b.endsAt,
            timezone: tz,
            partyMin: b.partyMin,
            partyMax: b.partyMax,
            peopleSoFar: count,
            hostNote: b.hostNote,
            hostEmail: b.shareHostEmail ? b.event.host.email : null,
            respondBy: b.respondBy,
            goNoGoAt: goNoGoFor(b.event),
            revision: b.revision,
            reminder: true,
          });
          subject = text.subject;
          paragraphs = text.body;
          buttons = [
            { label: t('venueEmail.yes'), url: `${page}?a=yes` },
            { label: t('venueEmail.no'), url: `${page}?a=no` },
          ];
          tail = text.tail;
          break;
        }
        case 'receipt_yes':
          subject = t('venueEmail.receiptYesSubject', { day });
          paragraphs = [
            b.status === 'held'
              ? t('venueEmail.receiptYesHeld', { host, goNoGo })
              : t('venueEmail.receiptYesConfirmed', { host }),
            ...withdraw,
          ];
          break;
        case 'receipt_no':
          subject = t('venueEmail.receiptNoSubject', { day });
          paragraphs = [t('venueEmail.receiptNo', { host })];
          break;
        case 'go':
          subject = t('venueEmail.goSubject', { day });
          paragraphs = [t('venueEmail.go', { count }), ...withdraw];
          break;
        case 'count':
          subject = t('venueEmail.countSubject', { count });
          paragraphs = [t('venueEmail.count', { count }), ...withdraw];
          break;
        case 'cancelled': {
          // Never the title or a reason; the time the venue was last told.
          subject = t('venueEmail.cancelledSubject', { day });
          const start = longWhen(b.startsAt, tz);
          paragraphs = [
            b.answeredAt
              ? t('venueEmail.cancelled', { start })
              : t('venueEmail.cancelledUnanswered', { start }),
          ];
          break;
        }
        case 'lapsed':
          subject = t('venueEmail.lapsedSubject', { day });
          paragraphs = [t('venueEmail.lapsed')];
          break;
        case 'receipt_withdrawn':
          subject = t('venueEmail.withdrawnSubject', { day });
          paragraphs = [t('venueEmail.withdrawn', { host })];
          break;
      }
      return {
        kind,
        // A reminder repeats the request, so it carries the current name.
        told: notice === 'reminder' ? titleHash(b.eventTitle) : null,
        email: venueEmail({
          to: b.vendor.contactEmail!,
          subject,
          paragraphs,
          buttons,
          tail,
          venueName: b.vendor.name,
          footerUrl: page,
        }),
      };
    });
    if (!prepared) return;
    await this.email.send(prepared.email);
    await this.prisma.vendorEmail.createMany({
      data: [{ bookingId: ref.bookingId, revision: ref.revision, kind: prepared.kind }],
      skipDuplicates: true,
    });
    if (prepared.told) {
      await this.prisma.vendorBooking.updateMany({
        where: { id: ref.bookingId, revision: ref.revision, status: 'requested' },
        data: { toldTitleHash: prepared.told },
      });
    }
  }

  /**
   * A rename job is due: the venue hears the latest name, only if it differs from
   * the one it was last sent, and at most RENAMES_PER_DAY times a day per booking
   * and per vendor and series. Dates of one series at the same venue that need
   * the same news share one email, with a cancel link for each date.
   *
   * The name is marked as told before the send (a compare-and-set on each row), so
   * two jobs at once send it once; a failed send puts the old mark back for the
   * retry. A worker lost between the two leaves that rename unsent: the venue's
   * page always shows the current name.
   */
  private async sendRename(ref: BookingRef, now: Date) {
    const prepared = await this.prisma.$transaction(async (tx: Tx) => {
      const b = await tx.vendorBooking.findUnique({
        where: { id: ref.bookingId },
        include: { vendor: true, event: true },
      });
      if (!b || b.revision !== ref.revision || !NOTICE_FITS.renamed(b)) return null;
      // A date that has started, or an event staff removed (its title is blanked,
      // which would read "an event" and hint at the removal): nothing is sent.
      if (b.startsAt.getTime() <= now.getTime() || b.event.removedAt || !b.eventTitle.trim()) {
        return null;
      }
      const hash = titleHash(b.eventTitle);
      if (b.toldTitleHash === hash) return null;
      // Not to a paused vendor (see sendNotice).
      if (b.vendor.status !== 'active') return null;
      if (!(await this.bookings.contactUsable(tx, b.vendor))) return null;

      const seriesId = b.event.seriesId;
      const candidates = seriesId
        ? await tx.vendorBooking.findMany({
            where: {
              vendorId: b.vendorId,
              status: { in: ['held', 'confirmed'] },
              startsAt: { gt: now },
              event: { seriesId },
            },
            include: { vendor: true, event: true },
          })
        : [b];
      // Every rename email this host sent this venue in the window; the booking and
      // series counts are subsets of it. One email writes a row per date it covers,
      // all with the same time, so times are counted once.
      const recent = await tx.vendorEmail.findMany({
        where: {
          booking: { vendorId: b.vendorId, event: { hostUserId: b.event.hostUserId } },
          kind: { startsWith: 'rn:' },
          sentAt: { gt: new Date(now.getTime() - RENAME_WINDOW_MS) },
        },
        select: { bookingId: true, sentAt: true },
      });
      const seriesIds = new Set([b.id, ...candidates.map((c) => c.id)]);
      const times = (rows: typeof recent) => rows.map((r) => r.sentAt.getTime());
      const waits = [
        windowFreesAt(times(recent.filter((r) => r.bookingId === b.id)), RENAMES_PER_DAY),
        windowFreesAt(times(recent.filter((r) => seriesIds.has(r.bookingId))), RENAMES_PER_DAY),
        windowFreesAt(times(recent), RENAMES_PER_DAY_HOST_VENUE),
      ].filter((w): w is number => w !== null);
      if (waits.length) {
        // Capped: one job (the name is unique per booking) for when the window has
        // room, so the venue still hears the latest name then.
        await this.jobs.schedule(
          tx,
          'vendor_rename',
          b,
          new Date(Math.max(...waits) + JOB_EARLY_MS + 1000),
        );
        return null;
      }

      const group = [b, ...candidates.filter((o) => o.id !== b.id)]
        .filter((o) => titleHash(o.eventTitle) === hash && o.toldTitleHash !== hash)
        .sort((x, y) => (x.id < y.id ? -1 : 1));
      const taken: typeof group = [];
      for (const o of group) {
        const { count } = await tx.vendorBooking.updateMany({
          where: {
            id: o.id,
            status: { in: ['held', 'confirmed'] },
            OR: [{ toldTitleHash: null }, { toldTitleHash: { not: hash } }],
          },
          data: { toldTitleHash: hash },
        });
        if (count) taken.push(o);
      }
      if (!taken.some((o) => o.id === b.id)) return null;
      taken.sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());

      const tz = b.event.timezone;
      const sentTo = b.vendor.contactEmail!;
      const lines: string[] = [];
      let footer = '';
      for (const o of taken) {
        const token = await this.links.mint(tx, o, 'withdraw', o.startsAt, sentTo);
        const url = this.url(`/venue/answer/${token}`);
        if (o.id === b.id) footer = url;
        lines.push(
          taken.length === 1
            ? t('venueEmail.withdrawLink', { url })
            : t('venueEmail.withdrawLinkDay', { day: dayShort(o.startsAt, tz), url }),
        );
      }
      return {
        rows: taken.map((o) => ({ id: o.id, revision: o.revision, before: o.toldTitleHash })),
        hash,
        kind: renameKind(b.eventTitle),
        email: venueEmail({
          to: sentTo,
          subject: t('venueEmail.renamedSubject', {
            day: taken.map((o) => dayShort(o.startsAt, tz)).join(', '),
          }),
          paragraphs: [t('venueEmail.renamed', { title: shownTitle(b.eventTitle) }), ...lines],
          venueName: b.vendor.name,
          footerUrl: footer,
        }),
      };
    });
    if (!prepared) return;
    try {
      await this.email.send(prepared.email);
    } catch (error) {
      for (const r of prepared.rows) {
        await this.prisma.vendorBooking.updateMany({
          where: { id: r.id, toldTitleHash: prepared.hash },
          data: { toldTitleHash: r.before },
        });
      }
      throw error;
    }
    await this.prisma.vendorEmail.createMany({
      data: prepared.rows.map((r) => ({
        bookingId: r.id,
        revision: r.revision,
        kind: prepared.kind,
      })),
      skipDuplicates: true,
    });
  }

  /** The host's inbox item, push and email, through the notifier (once per message, settings respected). */
  hostNotice(bookingId: string, notice: VenueHostNotice) {
    return this.notifier.venueBooking(bookingId, notice);
  }

  /** Staff are told about a flag (OPS_EMAIL, when set). Ids only, never the address. */
  async flagged(bookingId: string, kind: VenueFlagKind) {
    if (!this.env.OPS_EMAIL) return;
    const b = await this.prisma.vendorBooking.findUnique({
      where: { id: bookingId },
      include: { vendor: true },
    });
    if (!b) return;
    await this.email.send(
      plainEmail({
        to: this.env.OPS_EMAIL,
        subject: t('venueEmail.flagSubject', { kind }),
        paragraphs: [t('venueEmail.flagBody', { vendor: b.vendor.name, booking: b.id })],
        link: { label: t('venueEmail.flagLink'), url: this.url('/admin') },
        settingsUrl: this.url('/you/settings'),
      }),
    );
  }
}
