import { z } from 'zod';
import { VENUE_NOTICES, type VenueNotice } from '../vendors/connectors/types.js';

/**
 * Every message that goes through the outbox, with its payload. The prefix before
 * the dot picks the SQS queue (ADR 0006).
 */
export interface OutboxMessages {
  /**
   * A sign-up failed the 18+ check; the worker deletes the Cognito user (ADR 0011).
   * `userId` is the removed row, which the worker checks before deleting (WRK-7).
   */
  'identity.user_rejected_underage': { userId: string; cognitoUsername: string };

  /** Someone asked to join an approval event: tell the host (screen 5.9). */
  'notifications.participation_requested': { participationId: string };
  /** The host approved or declined a request (screen 4.4). */
  'notifications.participation_decided': { participationId: string; approved: boolean };
  /** Someone is in: send "You're in" with a calendar file (screen 4.5). */
  'notifications.participation_joined': { participationId: string };
  /** The host cancelled: tell everyone who was going or waiting. */
  'notifications.event_cancelled': { eventId: string };
  /**
   * A moderator removed the event (and its series, ADR 0056): tell its hosts and
   * guests once, without its text. Who hears and what about is fixed at removal,
   * before places are released, so a restore in between changes nothing.
   */
  'notifications.event_removed': {
    /** The reported date. */
    eventId: string;
    timezone: string;
    /** When the reported date starts, for the hosts' notice. */
    startsAt: string;
    hosts: string[];
    guests: {
      userId: string;
      /** Dates still to come they held, waited for or asked for, now cancelled. */
      upcoming: { eventId: string; startsAt: string; endsAt: string; calendar: boolean }[];
      /** The latest date already over that they went to, if any. */
      lastPast: string | null;
      /** The latest date still to come that was already cancelled before the removal. */
      lastCancelled?: string | null;
    }[];
  };
  /** Time or place changed after people joined. */
  'notifications.event_changed': { eventId: string; changed: ('time' | 'venue')[] };
  /**
   * A reminder job ran: tell everyone going. Queued in the job's transaction so a
   * failed send is retried, per recipient, rather than lost (B031).
   */
  'notifications.reminder': { eventId: string; when: '24h' | '2h' };
  /** The event-complete job ran: "Would you go again?" to everyone who attended. */
  'notifications.after_event': { eventId: string };

  /** Create, move or delete the EventBridge schedule for a scheduled_jobs row. */
  'platform.schedule_sync': { jobId: string };
  /** A scheduled job is due (sent by EventBridge Scheduler, or the local poller). */
  'platform.job_due': { jobId: string };
  /** Create the next occurrences of a recurring series. */
  'platform.series_materialize': { seriesId: string };
  /** Check an uploaded image and publish or reject it. */
  'platform.media_moderate': { mediaId: string };
  /** Delete photos from the bucket and the CDN; their rows are already gone (T06). */
  'platform.media_purge': { media: { id: string; mime: string }[] };

  /** Build the files of a data export (ADR 0051). Ids only, never content. */
  'platform.data_export_build': { exportId: string };
  /** Delete the files of data exports whose rows ended (deleted, replaced, failed). */
  'platform.data_export_purge': { exportIds: string[] };
  /** A data export is ready: tell its owner, with a link to the page, never to the file. */
  'notifications.data_export_ready': { exportId: string };

  /** Someone saved a person; tell them, and say so if it made them friends. */
  'notifications.person_saved': { saverId: string; savedId: string; friends: boolean };
  /** A friend invited someone to an event. */
  'notifications.invited': { inviteId: string };
  /** A community published an event: tell its members. */
  'notifications.community_event': { eventId: string };
  /**
   * The rest of a community event's members, after `after` in user id order
   * (F006). `origin` is the first message's id, which keys every delivery.
   */
  'notifications.community_event_part': { eventId: string; origin: string; after: string };
  /** Someone asked to join a request-only community. */
  'notifications.community_requested': { communityId: string; userId: string };
  /** A community host let someone in. */
  'notifications.community_approved': { communityId: string; userId: string };
  /** A report was filed: email the operators (no admin console needed to notice). */
  'notifications.report_filed': { reportId: string };
  /** A moderator warned someone. */
  'notifications.warning': { userId: string };
  /** Remove a deleted account from the identity provider (checked first, WRK-7). */
  'identity.user_deleted': { userId: string; cognitoUsername: string };

  /** A verified provider webhook was stored in webhook_inbox (payments.md). */
  'payments.webhook_received': { inboxId: string };
  /** A payment job is due (hold window, go/no-go, deadlines, payouts, reconciliation). */
  'payments.job_due': { jobId: string };
  /** Place a hold (or a charge) for a payments row, off-session. */
  'payments.place_hold': { paymentId: string };
  /** Capture a held payment (the event is confirmed). */
  'payments.capture': { paymentId: string };
  /** Cancel a hold (not happening, or the spot was given up before go/no-go). */
  'payments.refund': { refundId: string };
  /** Take back an early payout after the host cancelled (ADR 0014). */
  'payments.recover_transfer': { transferId: string };
  /**
   * `held`: set when a hold that landed with no spot behind it is being
   * cancelled (a late hold on a cancelled row, an earlier attempt, a spot that
   * was gone), so the person's answer can say a hold went through (`answerCheck`).
   */
  'payments.cancel': { paymentId: string; held?: boolean };
  /** Tell people about money: holds, outcomes, failures (screens 4.6 and 4.7). */
  /**
   * `checking`: the person's payments being checked, so the text says so
   * instead of anything about money. `answers`: this is the answer for the
   * notices that named those payments.
   */
  'notifications.payment': {
    participationId: string;
    notice: PaymentNotice;
    checking?: string[];
    answers?: string[];
    /** The refund a refund notice is about (`Refunds.lateSuccess`). */
    refundId?: string;
  };

  /**
   * Go/no-go decided a paid event: tell the host and co-hosts, once. Queued with
   * the decision. `peopleIn` is how many had a spot with a working card then.
   */
  'notifications.go_no_go': { eventId: string; happening: boolean; peopleIn: number };

  /** Email a venue the request for this revision (ADR 0049). Never carries a token. */
  'vendors.send_request': { bookingId: string; revision: number };
  /** Email a venue one notice about its booking. */
  'vendors.send_notice': { bookingId: string; revision: number; notice: VenueNotice };
  /** A venue-request job is due (send, reminder, expiry, head count). */
  'vendors.job_due': { jobId: string };
  /** Tell the host what happened to their venue request. */
  'notifications.venue_booking': { bookingId: string; notice: VenueHostNotice };
  /** A venue flagged a request: email the operators. */
  'notifications.venue_flagged': { bookingId: string; kind: VenueFlagKind };

  /** A recap photo passed its check: tell the people who can see it (ADR 0050). */
  'notifications.recap_posted': { recapId: string };
  /** The rest of those people, as for `community_event_part` (F006). */
  'notifications.recap_posted_part': { recapId: string; origin: string; after: string };
  /** Someone else took a recap photo down: tell the person who added it. */
  'notifications.recap_removed': { recapId: string; reason: RecapRemovedNotice };
}

export const RECAP_REMOVED_NOTICES = ['host', 'person_in_photo', 'moderator'] as const;
export type RecapRemovedNotice = (typeof RECAP_REMOVED_NOTICES)[number];

export const VENUE_HOST_NOTICES = [
  'yes',
  'no',
  'expired',
  'not_sent',
  'withdrawn',
  'cannot_reask',
  'closed_by_staff',
  'not_asked',
] as const;
export type VenueHostNotice = (typeof VENUE_HOST_NOTICES)[number];
export const VENUE_FLAG_KINDS = ['not_us', 'bad_request', 'stop_emails'] as const;
export type VenueFlagKind = (typeof VENUE_FLAG_KINDS)[number];

export const PAYMENT_NOTICES = [
  'hold_failed',
  'hold_fix_expired',
  // The spot went at go/no-go because the provider never answered (D003).
  'hold_unplaced',
  'happening',
  'charged_after',
  'not_charged_after',
  'declined_released',
  'not_happening',
  'capture_failed',
  'capture_failed_host',
  'capture_failed_host_after',
  'refunded',
  'refund_returned',
  'waitlist_offer',
  'waitlist_offer_expired',
  'waitlist_offer_lapsed',
  'waitlist_not_happening',
  'waitlist_event_cancelled',
  // The answer for a payment that was being checked (`PaymentEngine.answerCheck`).
  'checked_not_charged',
  'checked_refunded',
  // A hold landed with no spot behind it, and is being cancelled (review of #106, point 3).
  'checked_hold_cancelled',
] as const;
export type PaymentNotice = (typeof PAYMENT_NOTICES)[number];

/**
 * Guest notices whose text says whether money was taken. Sent while one of the
 * person's payments is being checked, they say we're still checking instead
 * (`checking` in the payload; `PaymentEngine.checkingPayments`). A test fails
 * if a notice's text says nobody was charged and it is not listed here.
 */
export const CHECKABLE_NOTICES: readonly PaymentNotice[] = [
  'hold_failed',
  'hold_fix_expired',
  'hold_unplaced',
  'not_charged_after',
  'declined_released',
  'not_happening',
  'capture_failed',
  'waitlist_not_happening',
  'waitlist_event_cancelled',
];

export type OutboxMessageType = keyof OutboxMessages;

export type QueueName = 'identity' | 'notifications' | 'platform' | 'vendors' | 'payments';

export function queueFor(type: OutboxMessageType): QueueName {
  return type.slice(0, type.indexOf('.')) as QueueName;
}

/** The body the relay publishes and the worker consumes. */
export interface Envelope<T extends OutboxMessageType = OutboxMessageType> {
  id: string;
  type: T;
  aggregateType: string;
  aggregateId: string;
  payload: OutboxMessages[T];
  createdAt: string;
}

const id = z.uuid();

/**
 * What each message must carry, checked by the worker before a handler runs
 * (security review WRK-11). A message that fails is logged and dropped rather
 * than retried until the dead-letter queue: it would fail the same way every time.
 */
export const payloadSchemas: { [T in OutboxMessageType]: z.ZodType<OutboxMessages[T]> } = {
  'identity.user_rejected_underage': z.object({ userId: id, cognitoUsername: z.string().min(1) }),
  'notifications.participation_requested': z.object({ participationId: id }),
  'notifications.participation_decided': z.object({
    participationId: id,
    approved: z.boolean(),
  }),
  'notifications.participation_joined': z.object({ participationId: id }),
  'notifications.event_cancelled': z.object({ eventId: id }),
  'notifications.event_removed': z.object({
    eventId: id,
    timezone: z.string().min(1),
    startsAt: z.iso.datetime(),
    hosts: z.array(id),
    guests: z.array(
      z.object({
        userId: id,
        upcoming: z.array(
          z.object({
            eventId: id,
            startsAt: z.iso.datetime(),
            endsAt: z.iso.datetime(),
            calendar: z.boolean(),
          }),
        ),
        lastPast: z.iso.datetime().nullable(),
        lastCancelled: z.iso.datetime().nullable().optional(),
      }),
    ),
  }),
  'notifications.event_changed': z.object({
    eventId: id,
    changed: z.array(z.enum(['time', 'venue'])),
  }),
  'notifications.reminder': z.object({ eventId: id, when: z.enum(['24h', '2h']) }),
  'notifications.after_event': z.object({ eventId: id }),
  'platform.schedule_sync': z.object({ jobId: id }),
  'platform.job_due': z.object({ jobId: id }),
  'platform.series_materialize': z.object({ seriesId: id }),
  'platform.media_moderate': z.object({ mediaId: id }),
  'platform.media_purge': z.object({
    media: z.array(z.object({ id, mime: z.string().min(1) })),
  }),
  'platform.data_export_build': z.object({ exportId: id }),
  'platform.data_export_purge': z.object({ exportIds: z.array(id).max(100) }),
  'notifications.data_export_ready': z.object({ exportId: id }),
  'notifications.person_saved': z.object({
    saverId: id,
    savedId: id,
    friends: z.boolean(),
  }),
  'notifications.invited': z.object({ inviteId: id }),
  'notifications.community_event': z.object({ eventId: id }),
  'notifications.community_event_part': z.object({ eventId: id, origin: id, after: id }),
  'notifications.community_requested': z.object({ communityId: id, userId: id }),
  'notifications.community_approved': z.object({ communityId: id, userId: id }),
  'notifications.report_filed': z.object({ reportId: id }),
  'notifications.warning': z.object({ userId: id }),
  'identity.user_deleted': z.object({ userId: id, cognitoUsername: z.string().min(1) }),
  'payments.webhook_received': z.object({ inboxId: id }),
  'payments.job_due': z.object({ jobId: id }),
  'payments.place_hold': z.object({ paymentId: id }),
  'payments.capture': z.object({ paymentId: id }),
  'payments.cancel': z.object({ paymentId: id, held: z.boolean().optional() }),
  'payments.refund': z.object({ refundId: id }),
  'payments.recover_transfer': z.object({ transferId: id }),
  'notifications.payment': z.object({
    participationId: id,
    notice: z.enum(PAYMENT_NOTICES),
    checking: z.array(id).min(1).max(50).optional(),
    answers: z.array(id).min(1).max(50).optional(),
    refundId: id.optional(),
  }),
  'notifications.go_no_go': z.object({
    eventId: id,
    happening: z.boolean(),
    peopleIn: z.number().int().min(0),
  }),
  'vendors.send_request': z.object({ bookingId: id, revision: z.number().int().min(1) }),
  'vendors.send_notice': z.object({
    bookingId: id,
    revision: z.number().int().min(1),
    notice: z.enum(VENUE_NOTICES),
  }),
  'vendors.job_due': z.object({ jobId: id }),
  'notifications.venue_booking': z.object({ bookingId: id, notice: z.enum(VENUE_HOST_NOTICES) }),
  'notifications.venue_flagged': z.object({ bookingId: id, kind: z.enum(VENUE_FLAG_KINDS) }),
  'notifications.recap_posted': z.object({ recapId: id }),
  'notifications.recap_posted_part': z.object({ recapId: id, origin: id, after: id }),
  'notifications.recap_removed': z.object({
    recapId: id,
    reason: z.enum(RECAP_REMOVED_NOTICES),
  }),
};

const envelopeShape = z.object({
  id,
  type: z.string().min(1).max(100),
  aggregateType: z.string(),
  aggregateId: z.string(),
  payload: z.unknown(),
  createdAt: z.string(),
});

function isKnownType(type: string): type is OutboxMessageType {
  return Object.hasOwn(payloadSchemas, type);
}

/**
 * Parses a queue message body into an envelope, or says why it can't. A
 * well-formed envelope of a type this build doesn't know is `retry: true`:
 * during a rolling deploy a newer worker may have published it, and a worker
 * on the new build will handle it (or it ends in the dead-letter queue). So is
 * a known type whose payload fails only on values outside a list (a payment
 * notice added later, say): every other field checked out, so a newer build
 * probably wrote it. Anything else wrong with the payload is malformed.
 */
export function parseEnvelope(
  body: string,
): { ok: true; envelope: Envelope } | { ok: false; reason: string; retry?: true } {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'not JSON' };
  }
  const outer = envelopeShape.safeParse(raw);
  if (!outer.success) return { ok: false, reason: 'not an envelope' };
  if (!isKnownType(outer.data.type)) return { ok: false, reason: 'unknown type', retry: true };
  const payload = payloadSchemas[outer.data.type].safeParse(outer.data.payload);
  if (!payload.success) {
    // z.enum and z.literal report a value outside their list as `invalid_value`.
    if (payload.error.issues.every((issue) => issue.code === 'invalid_value')) {
      return { ok: false, reason: `unknown value in ${outer.data.type}`, retry: true };
    }
    return { ok: false, reason: `bad payload for ${outer.data.type}` };
  }
  return { ok: true, envelope: { ...outer.data, payload: payload.data } as Envelope };
}
