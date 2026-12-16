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
import { Notifier } from '../worker/notifier.js';
import { goNoGoFor, nudgeAt, stillSendable } from './booking-rules.js';
import { connectorFor } from './connectors/registry.js';
import type { BookingRef, VenueNotice } from './connectors/types.js';
import { dayShort, longWhen, requestText } from './request-text.js';
import { VendorBookings } from './vendor-bookings.js';
import { venueEmail } from './vendor-email.js';
import { isVendorJob, VendorJobs, type VendorJobPayload } from './vendor-jobs.js';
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
      case 'vendor_request_expire':
        return this.expire(bookingId);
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
        data: { sentAt: now, sendFailedAt: null },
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
    const prepared = await this.prisma.$transaction(async (tx: Tx) => {
      const b = await tx.vendorBooking.findUnique({
        where: { id: ref.bookingId },
        include: {
          vendor: true,
          event: { include: { host: { include: { profile: true } }, cohosts: true } },
        },
      });
      if (!b || b.revision !== ref.revision || !NOTICE_FITS[notice](b)) return null;
      const kind = notice === 'renamed' ? renameKind(b.eventTitle) : notice;
      const sent = await tx.vendorEmail.findUnique({
        where: { bookingId_revision_kind: { bookingId: b.id, revision: b.revision, kind } },
      });
      if (sent || !(await this.bookings.contactUsable(tx, b.vendor))) return null;
      if (notice === 'renamed') {
        // Two renames queued together: the first message sends the newest title,
        // the second has nothing new to say.
        const last = await tx.vendorEmail.findFirst({
          where: { bookingId: b.id, revision: b.revision, kind: { startsWith: 'rn:' } },
          orderBy: { sentAt: 'desc' },
        });
        if (last && last.kind.split(':')[2] === kind.split(':')[2]) return null;
      }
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
        case 'renamed':
          subject = t('venueEmail.renamedSubject', { day });
          paragraphs = [t('venueEmail.renamed', { title: b.eventTitle }), ...withdraw];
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
