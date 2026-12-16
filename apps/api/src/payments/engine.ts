import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { v7 as uuidv7 } from 'uuid';
import type { Payment } from '../generated/prisma/client.js';
import { CHECKABLE_NOTICES, type PaymentNotice } from '../outbox/messages.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { capturePosting, Ledger, processingFeePosting } from './ledger.js';
import { JOB_EARLY_MS, PaymentJobs, type PaymentJobPayload } from './payment-jobs.js';
import {
  PAYMENT_PROVIDER,
  ProviderError,
  type PaymentIntentResult,
  type PaymentProvider,
} from './provider/types.js';
import { holdFixDeadline } from './timeline.js';
import { nextPaymentStatus, type PaymentStatus } from './transitions.js';

/** Payment rows whose PaymentIntent may still need cancelling when a spot goes. */
export const OPEN_PAYMENT: PaymentStatus[] = ['pending', 'requires_action', 'held'];

/** A hold (capture later) or a charge (joining a confirmed event), read from the row's key. */
export function captureMode(payment: Pick<Payment, 'idempotencyKey'>): 'manual' | 'automatic' {
  return payment.idempotencyKey.startsWith('charge:') ? 'automatic' : 'manual';
}

/** The key prefix of a charge for a spot taken through a waitlist offer (a new card for it too). */
const WAITLIST_CHARGE = 'charge:waitlist:';

/**
 * Whether this charge pays for a spot taken through a waitlist offer, read from
 * the row's key. Only such a charge refills someone else's spot (payments.md,
 * refund policy: "if the spot is refilled from the waitlist").
 */
export function fromWaitlist(payment: Pick<Payment, 'idempotencyKey'>): boolean {
  return payment.idempotencyKey.startsWith(WAITLIST_CHARGE);
}

/**
 * How long a spot whose on-session payment failed outside the request (a 3-D
 * Secure step that failed later, say) waits for another card before it is
 * released, at most until go/no-go.
 */
const ON_SESSION_FIX_MS = 5 * 60_000;

/**
 * A "fix your card" deadline closer than this is not offered: the spot goes
 * straight away instead. Twice the time a job may run early, so the
 * `pay_hold_fix` job cannot release the spot between recording an on-session
 * failure and the request's own answer (unless the request stalls for a
 * minute between its two transactions).
 */
const FIX_WINDOW_MIN_MS = 2 * JOB_EARLY_MS;

/**
 * How long an on-session payment waits for its 3-D Secure step before it counts
 * as abandoned (`actionTimedOut`), never past the event's start. Nothing else
 * would end it: no provider event arrives for a step that was never finished.
 */
export const ACTION_TIMEOUT_MS = 15 * 60_000;

/**
 * An on-session payment is placed by the request itself, so no queue message
 * retries it when the call fails without an answer (a timeout, a 5xx, the API
 * stopped). A `pay_place_retry` job does (`retryPlacement`): every
 * `PLACE_RETRY_MS`, until the payment is `PLACE_GIVE_UP_MS` old. That is far
 * inside the time the provider remembers an idempotency key (24 hours,
 * UNVERIFIED), so a retry can never place a second hold or charge.
 */
export const PLACE_RETRY_MS = 2 * 60_000;
export const PLACE_GIVE_UP_MS = 15 * 60_000;

/**
 * A hold the hold window places off-session goes out as one queue message,
 * which is tried five times in about five minutes and then dead-lettered. A
 * provider outage longer than that would leave it untried until go/no-go
 * (bug hunt three, D003). `pay_hold_retry`, booked with the message, places it
 * again under the same key and with the same parameters every `HOLD_RETRY_MS`,
 * the first time after the queue has given up, until the payment is
 * `HOLD_RETRY_END_MS` old. That end keeps every try well inside the time the
 * provider remembers a key (24 hours, UNVERIFIED), so a try can only ever read
 * back a hold already placed, never place a second one. Go/no-go waits for
 * these tries (`PaymentsWorker.goNoGo`).
 */
export const HOLD_RETRY_MS = 15 * 60_000;
export const HOLD_RETRY_END_MS = 12 * 3600_000;
/**
 * How long a try counts as running after the job runner marked its
 * `pay_hold_retry` job `done`: the runner does that when it hands the job to
 * the payments queue, before `retryHold` books the next try. The queue's five
 * deliveries (about five minutes) fit well inside (`holdsBeingTried`).
 */
export const HOLD_RETRY_RUN_MS = HOLD_RETRY_MS;

/**
 * A payment cancelled here because the provider had no record of it is asked
 * about once more this long after (`recheckUnplaced`), as ADR 0048 does for
 * transfers: a call still on its way, or a list that lagged, has caught up by then.
 */
export const UNPLACED_RECHECK_MS = 24 * 3600_000;
/** When that second lookup is tried again if the provider does not answer it. */
const RECHECK_RETRY_MS = 3600_000;
/**
 * A check still open this long after the payment was cancelled (its lookup was
 * due a day earlier) is handed to a person: the provider has not answered for
 * a day, or the run died (`overdueChecks`, `payment_check_overdue`).
 */
export const CHECK_OVERDUE_MS = UNPLACED_RECHECK_MS + 24 * 3600_000;
/** How long after its run time a check whose run died is still looked at (`overdueChecks`). */
export const CHECK_DEAD_RUN_ALARM_MS = 7 * 24 * 3600_000;

/**
 * `pay_cancel_retry` looks this many times (about an hour at 2 minutes a look,
 * longer while the payment is processing), then stops and logs
 * `payment_cancel_given_up` for a person (payments-alarms.md). A hold left
 * uncancelled lapses at the provider on its own (after about 7 days for Stripe
 * cards, UNVERIFIED); a charge that lands is recorded by its webhook like any
 * other.
 */
export const CANCEL_MAX_LOOKS = 30;

/** The `checking` field of a payment notice's payload, when there is one. */
const withChecking = (paymentIds: string[] | undefined) =>
  paymentIds?.length ? { checking: paymentIds } : {};

/** Intents that can still be cancelled: nothing was taken, or only held. */
const CANCELLABLE: PaymentIntentResult['status'][] = ['requires_capture', 'requires_action'];

/**
 * Whether a "fix your card" deadline can still be offered: far enough ahead
 * (`FIX_WINDOW_MIN_MS`), on an open event (before go/no-go), or on a confirmed
 * one for an on-session payment (a new card is a new charge, `fixCard`).
 */
function usableWindow(event: { status: string }, fixBy: Date, now: Date, onSession: boolean) {
  const open = event.status === 'open' || (onSession && event.status === 'confirmed');
  return open && fixBy.getTime() > now.getTime() + FIX_WINDOW_MIN_MS;
}

/** The completion job has run: the event is over (`paid_out` once the host is paid). */
export function isOver(event: { status: string }) {
  return event.status === 'completed' || event.status === 'paid_out';
}

/**
 * Whether the person was in when the event ended. The completion job marks
 * people `attended` only once their payment is captured (OQ-21); someone whose
 * payment was still open stays `going` on the finished event. Either way they
 * were in, and there is no spot left to give back.
 */
export function inAtEnd(event: { status: string }, participation: { status: string }) {
  return participation.status === 'attended' || (isOver(event) && participation.status === 'going');
}

/**
 * Whether a payment on a confirmed event has a spot behind it. A capture or
 * charge that lands after the event ended belongs to someone who was in then
 * (`going`, or `attended` if an earlier capture already counted them): it is
 * theirs to pay, not one to send back.
 */
function hasSpot(event: { status: string }, participation: { status: string }) {
  return (
    (['confirmed', 'completed'].includes(event.status) && participation.status === 'going') ||
    (event.status === 'completed' && participation.status === 'attended')
  );
}

/**
 * Whether a participation still waits for this payment's outcome. Someone who
 * was in when the event ended (`inAtEnd`) waits too: they may have paid.
 */
function awaits(p: {
  current: boolean;
  participation: { status: string; paymentState: string | null };
}) {
  return (
    p.current &&
    ['going', 'attended'].includes(p.participation.status) &&
    p.participation.paymentState === 'hold_pending'
  );
}

/** The key prefix of a hold placed while the person is on the page (short notice, a new card). */
const ON_SESSION_HOLD = 'hold_now:';

/**
 * Placed while the person is on the page, read from the row's key: a charge
 * always is (only the hold window places payments off-session, and those are
 * holds), and so is a hold keyed `hold_now:`. A provider webhook uses this to
 * leave an on-session decline to the request that placed it (review of #51).
 * A `hold:` row may be either: off-session, or on-session from before the
 * `hold_now:` key.
 */
export function placedOnSession(payment: Pick<Payment, 'idempotencyKey'>): boolean {
  return (
    payment.idempotencyKey.startsWith('charge:') ||
    payment.idempotencyKey.startsWith(ON_SESSION_HOLD)
  );
}

/**
 * Every call that moves money goes through here (payments.md; ADR 0034). Each
 * method is safe to run twice: it reads the row, calls the provider with the
 * row's own idempotency key, and records the result under a row lock with
 * forward-only transitions (`nextPaymentStatus`). The provider is never called
 * inside a database transaction.
 *
 * Two rules keep a payment from acting on a spot it no longer belongs to:
 * - Results are recorded under the event's row lock (taken before the payment's),
 *   the same lock joining, leaving, go/no-go and the host's cancel hold. What a
 *   result sees of the event and the participation is therefore settled.
 * - Only the participation's current payment (its latest attempt) changes the
 *   participation. A row left over from before someone left and rejoined, or
 *   from before a new card, is recorded and nothing more.
 */
type EventHook = (tx: Tx, eventId: string) => Promise<void>;
type LockedPayment = Awaited<ReturnType<PaymentEngine['lockPayment']>>;
type ChargeHook = (tx: Tx, payment: LockedPayment) => Promise<void>;
type UnbackedCaptureHook = (tx: Tx, payment: LockedPayment) => Promise<void>;

@Injectable()
export class PaymentEngine {
  private readonly spotHooks: EventHook[] = [];
  private readonly chargeHooks: ChargeHook[] = [];
  private readonly unbackedCaptureHooks: UnbackedCaptureHook[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly ledger: Ledger,
    private readonly jobs: PaymentJobs,
    private readonly logger: PinoLogger,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {
    logger.setContext(PaymentEngine.name);
  }

  /** The waitlist registers here: a paid spot opened up. */
  onSpotOpened(hook: EventHook) {
    this.spotHooks.push(hook);
  }

  /** Refunds register here: someone paid for a spot on a confirmed event (perhaps a refill). */
  onCharged(hook: ChargeHook) {
    this.chargeHooks.push(hook);
  }

  /**
   * Refunds register here: the provider reports a capture that no spot stands
   * behind (the host cancelled while it was in flight, or it is an earlier
   * attempt). The money goes straight back.
   */
  onCaptureWithoutSpot(hook: UnbackedCaptureHook) {
    this.unbackedCaptureHooks.push(hook);
  }

  /** A participation's current payment: its latest attempt. New attempts are added under the event lock. */
  currentPayment(tx: Tx, participationId: string) {
    return tx.payment.findFirst({ where: { participationId }, orderBy: { attempt: 'desc' } });
  }

  get enabled() {
    return this.provider !== null;
  }

  requireProvider(): PaymentProvider {
    if (!this.provider) throw new ServiceUnavailableException({ code: 'payments_off' });
    return this.provider;
  }

  /**
   * A new payments row for a participation, in the caller's transaction. The
   * amount is the participation's frozen price: the all-in price, or the host's
   * price alone on a rejoin that carries an earlier payment's fee
   * (`PaidCommit.commit`). Whatever it holds above the host's price is the fee.
   */
  async newPayment(
    tx: Tx,
    participation: { id: string; eventId: string; amountCents: number | null },
    mode: 'manual' | 'automatic',
    opts: { onSession?: boolean; fromWaitlist?: boolean } = {},
  ) {
    const attempts = await tx.payment.count({ where: { participationId: participation.id } });
    const { priceCents } = await tx.event.findUniqueOrThrow({
      where: { id: participation.eventId },
      select: { priceCents: true },
    });
    const amountCents = participation.amountCents ?? 0;
    const id = uuidv7();
    if (opts.onSession) await this.bookPlaceRetry(tx, id, new Date());
    return tx.payment.create({
      data: {
        id,
        participationId: participation.id,
        eventId: participation.eventId,
        attempt: attempts + 1,
        idempotencyKey:
          mode === 'automatic'
            ? `${opts.fromWaitlist ? WAITLIST_CHARGE : 'charge:'}${id}`
            : `${opts.onSession ? ON_SESSION_HOLD : 'hold:'}${id}`,
        amountCents,
        serviceFeeCents: Math.min(amountCents, Math.max(0, amountCents - priceCents)),
      },
    });
  }

  /** The same notice to many people, in one statement. */
  async notices(tx: Tx, participationIds: string[], notice: PaymentNotice) {
    const checking = CHECKABLE_NOTICES.includes(notice)
      ? await this.checkingPayments(tx, participationIds)
      : new Map<string, string[]>();
    await this.outbox.addMany(
      tx,
      'notifications.payment',
      participationIds.map((id) => ({
        aggregate: { type: 'participation', id },
        payload: { participationId: id, notice, ...withChecking(checking.get(id)) },
      })),
    );
  }

  async notice(
    tx: Tx,
    participationId: string,
    notice: PaymentNotice,
    opts: { answers?: string[]; refundId?: string } = {},
  ) {
    const checking = CHECKABLE_NOTICES.includes(notice)
      ? (await this.checkingPayments(tx, [participationId])).get(participationId)
      : undefined;
    await this.outbox.add(
      tx,
      'notifications.payment',
      { type: 'participation', id: participationId },
      {
        participationId,
        notice,
        ...withChecking(checking),
        ...(opts.answers && { answers: opts.answers }),
        ...(opts.refundId && { refundId: opts.refundId }),
      },
    );
  }

  /**
   * For each participation with payments being checked, their ids, any attempt.
   * Being checked: given up on because the provider had no record of it, and to
   * be asked about again (`pay_place_recheck`, ADR 0048). Until that answers
   * nobody knows whether it was charged, so a notice says we're still checking
   * instead of anything about money, and carries the ids: the answer goes once
   * to whoever was left asking (`answerCheck`). The job is marked `done` when it
   * is handed to the payments queue, before `recheckUnplaced` books the next
   * look, so a `done` one counts too while its payment is still cancelled; a
   * check that ended cancels its job, and one whose run died stops counting a
   * day later (the queue's dead-letter alarm covers that run).
   *
   * An off-session hold still being placed again (`holdsBeingTried`, D003) has
   * had no answer either, so it counts the same way. Its answer comes from
   * `apply`, or, once the spot has gone, from the recheck its cancel books
   * (`cancelUnplaced`).
   */
  async checkingPayments(tx: Tx, participationIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!participationIds.length) return out;
    const rows = await tx.payment.findMany({
      where: { participationId: { in: participationIds }, status: { in: ['canceled', 'pending'] } },
      orderBy: { attempt: 'asc' },
      select: { id: true, participationId: true, status: true, createdAt: true },
    });
    if (!rows.length) return out;
    const canceled = rows.filter((p) => p.status === 'canceled');
    const open = canceled.length
      ? await tx.scheduledJob.findMany({
          where: {
            scheduleName: { in: canceled.map((p) => `pay_place_recheck-${p.id}`) },
            OR: [
              { status: 'scheduled' },
              { status: 'done', updatedAt: { gt: new Date(Date.now() - UNPLACED_RECHECK_MS) } },
            ],
          },
          select: { scheduleName: true },
        })
      : [];
    const names = new Set(open.map((j) => j.scheduleName));
    const tried = await this.holdsBeingTried(
      tx,
      rows.filter((p) => p.status === 'pending'),
    );
    for (const p of rows) {
      const checking =
        p.status === 'canceled' ? names.has(`pay_place_recheck-${p.id}`) : tried.has(p.id);
      if (!checking) continue;
      out.set(p.participationId, [...(out.get(p.participationId) ?? []), p.id]);
    }
    return out;
  }

  /**
   * Of these pending payments, the off-session holds still being placed again
   * (`pay_hold_retry`, D003): a try is booked, or one was handed to the
   * payments queue in the last `HOLD_RETRY_RUN_MS` and tries remain. The job
   * runner marks the job `done` when it hands it over, before `retryHold` books
   * the next try, so a try that is running counts, as a running recheck does in
   * `checkingPayments`. One that ended at `HOLD_RETRY_END_MS` books no other and
   * does not count. Go/no-go waits for these (`PaymentsWorker.waitForHolds`).
   */
  async holdsBeingTried(tx: Tx, pending: { id: string; createdAt: Date }[]): Promise<Set<string>> {
    const out = new Set<string>();
    if (!pending.length) return out;
    const now = Date.now();
    const jobs = await tx.scheduledJob.findMany({
      where: {
        scheduleName: { in: pending.map((p) => `pay_hold_retry-${p.id}`) },
        OR: [
          { status: 'scheduled' },
          { status: 'done', updatedAt: { gt: new Date(now - HOLD_RETRY_RUN_MS) } },
        ],
      },
      select: { scheduleName: true, status: true },
    });
    const status = new Map(jobs.map((j) => [j.scheduleName, j.status]));
    for (const p of pending) {
      const s = status.get(`pay_hold_retry-${p.id}`);
      if (s === 'scheduled' || (s === 'done' && now - p.createdAt.getTime() < HOLD_RETRY_END_MS)) {
        out.add(p.id);
      }
    }
    return out;
  }

  /**
   * A check has ended. The notices that said we were still checking, and not
   * yet answered, are one open question about all the payments they named.
   * Once none of those is being checked any more, it gets one answer, worked
   * out from all of them, so two checks never answer twice or both ways:
   * refunded if one was charged and refunded; nothing if one was charged and
   * kept (its "charged" notice was the answer); otherwise not charged. Decided
   * from the outbox under the event's lock, so a webhook that settles a payment
   * first and the recheck that finds it later lead to the same single notice.
   */
  private async answerCheck(tx: Tx, participationId: string) {
    const said = await tx.outboxMessage.findMany({
      where: { messageType: 'notifications.payment', aggregateId: participationId },
      select: { payload: true },
    });
    const seen = said.map((m) => m.payload as { checking?: string[]; answers?: string[] });
    const answered = new Set(seen.flatMap((m) => m.answers ?? []));
    const open = new Set(
      seen.flatMap((m) => (m.checking?.some((id) => !answered.has(id)) ? m.checking : [])),
    );
    if (!open.size) return;
    const still = (await this.checkingPayments(tx, [participationId])).get(participationId);
    if (still?.some((id) => open.has(id))) return;
    const payments = await tx.payment.findMany({
      where: { id: { in: [...open] }, status: { in: ['captured', 'held'] } },
      select: { id: true, status: true, refunds: { select: { id: true } } },
    });
    const captured = payments.filter((p) => p.status === 'captured');
    const refunded = captured.some((p) => p.refunds.length > 0);
    if (captured.length && !refunded) return;
    // A hold that landed. Kept when it is the one the spot stands on (the spot
    // is then the answer, as a kept charge is); otherwise `apply` has asked for
    // it to be cancelled, and "it didn't go through" would not be true (review
    // of #106, point 3).
    const held = payments.filter((p) => p.status === 'held');
    // A hold that landed with no spot behind it and is already cancelled: on a
    // row cancelled here (found by a recheck or a webhook), on an earlier
    // attempt, or on a spot that was gone. `apply` marks each such cancel
    // `held`, and the outbox keeps it after the cancel has run. Cancels of
    // holds that never landed are unmarked (a late `requires_action`, a
    // release of an open payment), so "you weren't charged" stays their answer.
    let cancelling = false;
    if (!refunded) {
      const late = await tx.payment.findMany({
        where: { id: { in: [...open] }, status: 'canceled' },
        select: { id: true },
      });
      for (const p of late) {
        const asked = await tx.outboxMessage.count({
          where: {
            messageType: 'payments.cancel',
            aggregateId: p.id,
            payload: { path: ['held'], equals: true },
          },
        });
        if (asked) cancelling = true;
      }
    }
    if (!refunded && held.length) {
      const part = await tx.participation.findUniqueOrThrow({
        where: { id: participationId },
        select: { status: true, paymentState: true },
      });
      const current = await this.currentPayment(tx, participationId);
      const kept = (id: string) =>
        id === current?.id && part.status === 'going' && part.paymentState === 'held';
      if (held.every((p) => kept(p.id))) return;
      cancelling = true;
    }
    const answer = refunded
      ? 'checked_refunded'
      : cancelling
        ? 'checked_hold_cancelled'
        : 'checked_not_charged';
    await this.notice(tx, participationId, answer, { answers: [...open] });
  }

  /**
   * Locks the payment's event, then the payment, and reads both with the
   * participation. `current` says whether this row is the participation's latest
   * attempt: new attempts are only ever added under the same event lock.
   */
  async lockPayment(tx: Tx, paymentId: string) {
    const ref = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { eventId: true },
    });
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${ref.eventId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
    const p = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { participation: true, event: true },
    });
    const latest = await this.currentPayment(tx, p.participationId);
    return { ...p, current: latest?.id === p.id };
  }

  // -------------------------------------------------------------------------
  // Holds and charges
  // -------------------------------------------------------------------------

  /**
   * Places the hold (or charge) for a pending row. `offSession` is false only for
   * the short-notice commit, while the person is on the page.
   */
  async execute(
    paymentId: string,
    opts: { offSession: boolean; away?: boolean },
  ): Promise<Payment | null> {
    const provider = this.requireProvider();
    const p = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { participation: { include: { paymentMethod: true } } },
    });
    if (!p || p.status !== 'pending') return p;

    // Created at the provider already (we crashed before recording it): read it back.
    if (p.providerPaymentIntentId) {
      return this.apply(p.id, await provider.retrievePayment(p.providerPaymentIntentId), opts);
    }

    const customer = await this.prisma.paymentCustomer.findUnique({
      where: { userId: p.participation.userId },
    });
    const method = p.participation.paymentMethod;
    if (!customer || !method || method.removedAt) {
      return this.apply(
        p.id,
        { id: '', status: 'failed', amountCents: p.amountCents, failureCode: 'no_card' },
        opts,
      );
    }

    let result: PaymentIntentResult;
    try {
      result = await provider.createPayment(
        {
          customerId: customer.providerCustomerId,
          paymentMethodId: method.providerPaymentMethodId,
          amountCents: p.amountCents,
          currency: p.currency,
          capture: captureMode(p),
          offSession: opts.offSession,
          transferGroup: `event_${p.eventId}`,
          metadata: { payment_id: p.id, participation_id: p.participationId, event_id: p.eventId },
          description: 'Outpost event spot',
        },
        p.idempotencyKey,
      );
    } catch (error) {
      // The bank said "no" (`declined`): a failed payment, not a crash. A card
      // decline usually comes back as a failed payment, not an error (the
      // providers' `createPayment`). Anything else, an idempotency conflict included (`ProviderUnknownOutcome`:
      // another copy of this message may be placing the hold right now), is
      // thrown so the queue retries under the same key.
      if (!(error instanceof ProviderError)) throw error;
      if (!error.declined) {
        // Refused, but not by the bank: a request the provider calls invalid (a
        // test key with a live one, an object missing on our side). Not their
        // card, so nobody is told to fix it: a person looks (payments-alarms.md),
        // and it is left unanswered, so it is tried again and, if it never goes
        // through, the spot goes as a problem on our side (`hold_unplaced`).
        this.logger.error(
          { err: error, paymentId: p.id, code: error.code },
          'payment_request_invalid',
        );
        throw error;
      }
      result = { id: '', status: 'failed', amountCents: p.amountCents, failureCode: error.code };
    }
    return this.apply(p.id, result, opts);
  }

  /**
   * `execute` while the person is on the page. An error without an answer is not
   * theirs to deal with: the spot is taken and the payment may be on its way, so
   * the request answers with the state as it stands (`hold_pending`) and
   * `pay_place_retry`, booked with the payment, finishes it. That retry passes
   * `away`: the person may have left the page, so a decline is told to them.
   */
  async executeOnSession(
    paymentId: string,
    opts: { away?: boolean } = {},
  ): Promise<Payment | null> {
    try {
      return await this.execute(paymentId, { offSession: false, away: opts.away });
    } catch (error) {
      this.logger.warn({ err: error, paymentId }, 'payment_place_unanswered');
      return this.prisma.payment.findUnique({ where: { id: paymentId } });
    }
  }

  private bookPlaceRetry(tx: Tx, paymentId: string, now: Date, afterMs = PLACE_RETRY_MS) {
    return this.jobs.schedule(tx, 'pay_place_retry', paymentId, new Date(now.getTime() + afterMs), {
      payload: { paymentId },
    });
  }

  /**
   * `pay_place_retry`: an on-session payment with no recorded answer. It is
   * placed again under the same key and with the same parameters (on-session
   * included, which the key is bound to), so a call that did go through is only
   * read back. The next try is booked before the call, in the transaction that
   * checks the spot still waits for this payment: a worker that dies mid-call
   * loses nothing, and `apply` cancels the job once there is an answer.
   *
   * When the tries run out (or the event has started) nothing is placed any
   * more: the provider is asked what became of the calls already made
   * (`giveUp`). A payment it knows about but is still processing is never given
   * up here: it is read again until it has ended.
   */
  async retryPlacement(paymentId: string): Promise<void> {
    this.requireProvider();
    const next = await this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayment(tx, paymentId);
      if (p.status !== 'pending' || !awaits(p)) return null;
      const now = new Date();
      const started = p.event.startsAt <= now || !['open', 'confirmed'].includes(p.event.status);
      const old = now.getTime() - p.createdAt.getTime() >= PLACE_GIVE_UP_MS;
      const processing = p.providerPaymentIntentId !== null;
      await this.bookPlaceRetry(tx, p.id, now, processing ? ACTION_TIMEOUT_MS : undefined);
      return !processing && (started || old) ? 'give_up' : 'place';
    });
    if (next === 'place') await this.executeOnSession(paymentId, { away: true });
    if (next === 'give_up') await this.giveUp(paymentId);
  }

  /**
   * Books `pay_hold_retry` for an off-session hold, in the transaction that
   * queues its `payments.place_hold` (see `HOLD_RETRY_MS`). The job carries the
   * event, so go/no-go can see which holds are still being tried.
   */
  bookHoldRetry(tx: Tx, payment: { id: string; eventId: string }, now = new Date()) {
    return this.jobs.schedule(
      tx,
      'pay_hold_retry',
      payment.id,
      new Date(now.getTime() + HOLD_RETRY_MS),
      { eventId: payment.eventId, payload: { paymentId: payment.id } },
    );
  }

  /**
   * `pay_hold_retry`: an off-session hold with no answer from the provider. It
   * is placed again under the same key, off-session as before, while the spot
   * still waits for it on an open event. The next try is booked before the
   * call, so a worker that dies mid-call loses nothing, and `apply` cancels it
   * once there is an answer. A decline is an answer like any other ("fix your
   * card"); no answer at all is never told to the person as one.
   *
   * At `HOLD_RETRY_END_MS` nothing is placed any more: the failure is logged
   * for a person (`payment_hold_retry_given_up`, payments-alarms.md) and the
   * spot waits for go/no-go, which tells the person the problem was ours.
   */
  async retryHold(paymentId: string): Promise<void> {
    this.requireProvider();
    const place = await this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayment(tx, paymentId);
      if (p.status !== 'pending' || !awaits(p) || p.event.status !== 'open') return false;
      const now = new Date();
      if (now.getTime() - p.createdAt.getTime() >= HOLD_RETRY_END_MS) {
        this.logger.error(
          { paymentId: p.id, participationId: p.participationId, eventId: p.eventId },
          'payment_hold_retry_given_up',
        );
        return false;
      }
      await this.bookHoldRetry(tx, p, now);
      return true;
    });
    if (!place) return;
    try {
      await this.execute(paymentId, { offSession: true });
    } catch (error) {
      this.logger.warn({ err: error, paymentId }, 'payment_hold_unanswered');
    }
  }

  /**
   * The end of `retryPlacement`. The provider is asked for a payment made for
   * this row:
   * - found: that is the answer, recorded like any other. Someone whose charge
   *   went through keeps the spot they paid for;
   * - not found: the row is cancelled and the spot given back, as for an
   *   abandoned 3-D Secure step. "Not found" is asked again a day later
   *   (`recheckUnplaced`);
   * - no answer: nothing is decided. The job booked by `retryPlacement` asks again.
   */
  private async giveUp(paymentId: string) {
    const row = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    let found: PaymentIntentResult | null;
    try {
      found = await this.findPlaced(row);
    } catch (error) {
      this.logger.error({ err: error, paymentId }, 'payment_place_lookup_unanswered');
      return;
    }
    if (found) {
      await this.apply(paymentId, found, { away: true });
      return;
    }
    await this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayment(tx, paymentId);
      // Answered meanwhile (a webhook).
      if (p.status !== 'pending' || p.providerPaymentIntentId) return;
      const now = new Date();
      this.logger.error(
        { paymentId: p.id, participationId: p.participationId, eventId: p.eventId },
        'payment_place_given_up',
      );
      await tx.payment.update({
        where: { id: p.id },
        data: { status: 'canceled', canceledAt: now },
      });
      await this.jobs.cancel(tx, 'pay_place_retry', p.id);
      await this.bookRecheck(tx, p.id, UNPLACED_RECHECK_MS);
      if (awaits(p)) await this.abandoned(tx, p, now);
    });
  }

  /**
   * What the provider has for a payment row: read by its id, or looked up when
   * the answer to the call that made it was lost. Null when no call reached it.
   */
  private async findPlaced(p: Payment): Promise<PaymentIntentResult | null> {
    const provider = this.requireProvider();
    if (p.providerPaymentIntentId) return provider.retrievePayment(p.providerPaymentIntentId);
    const { userId } = await this.prisma.participation.findUniqueOrThrow({
      where: { id: p.participationId },
      select: { userId: true },
    });
    const customer = await this.prisma.paymentCustomer.findUnique({ where: { userId } });
    return customer ? provider.findPayment(customer.providerCustomerId, p.id, p.createdAt) : null;
  }

  private bookRecheck(tx: Tx, paymentId: string, afterMs: number) {
    return this.jobs.schedule(tx, 'pay_place_recheck', paymentId, new Date(Date.now() + afterMs), {
      payload: { paymentId },
    });
  }

  /**
   * `pay_place_recheck`: a row cancelled because the provider had no record of
   * it, a day later. A charge found now is recorded and refunded in full, a hold
   * is cancelled (`apply`), each once: the row's status, the refund's key and the
   * cancel's key are the same ones a late webhook uses. The next look is booked
   * before the provider is asked and dropped once it has answered. A charge
   * found is answered by `apply`; nothing taken (no payment, or a hold that is
   * cancelled) is answered here, under the event's lock (`answerCheck`).
   */
  async recheckUnplaced(paymentId: string): Promise<void> {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (p?.status !== 'canceled') return;
    await this.prisma.$transaction((tx) => this.bookRecheck(tx, paymentId, RECHECK_RETRY_MS));
    const found = await this.findPlaced(p);
    if (found && !['canceled', 'failed'].includes(found.status)) {
      this.logger.error(
        { paymentId, eventId: p.eventId, status: found.status },
        'payment_found_late',
      );
      await this.apply(paymentId, found);
      if (found.status === 'processing') return;
    }
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockPayment(tx, paymentId);
      await this.jobs.cancel(tx, 'pay_place_recheck', paymentId);
      // Ended: still cancelled (nothing taken), or settled by `apply`.
      await this.answerCheck(tx, locked.participationId);
    });
  }

  /**
   * Checks (`pay_place_recheck`) still open `CHECK_OVERDUE_MS` after their
   * payment was cancelled: booked again because the provider did not answer,
   * or handed to the queue by a run that died (marked `done`, nothing booked
   * after it). Someone was told "we're still checking" and has had no answer
   * for a day, so each is logged for a person (`payment_check_overdue`,
   * payments-alarms.md). Run hourly by the transfer sweep; at most `limit` a
   * run, and logged again each run while still open.
   */
  async overdueChecks(now = new Date(), limit = 50): Promise<string[]> {
    // `done` rows stay behind after every run, so only recent ones are read.
    // Safe: a check is booked when its payment is cancelled, for a day later,
    // and booked again only from a run, so its `runAt` is at least a day after
    // `canceledAt`. A dead run's `runAt` is therefore at most a day old when it
    // first counts as overdue (`CHECK_OVERDUE_MS` after `canceledAt`, or at the
    // hand-over if that is later), and it is logged every hour for at least
    // `CHECK_DEAD_RUN_ALARM_MS` minus that day. `scheduled` rows are one per
    // open check and are all read: one long past its time means the scheduler
    // itself is stuck.
    const jobs = await this.prisma.scheduledJob.findMany({
      where: {
        kind: 'pay_place_recheck',
        OR: [
          { status: 'scheduled' },
          {
            status: 'done',
            runAt: { gte: new Date(now.getTime() - CHECK_DEAD_RUN_ALARM_MS) },
          },
        ],
      },
      select: { scheduleName: true, status: true, runAt: true },
    });
    if (!jobs.length) return [];
    const byPayment = new Map(
      jobs.map((j) => [j.scheduleName.slice('pay_place_recheck-'.length), j]),
    );
    const overdue = await this.prisma.payment.findMany({
      where: {
        id: { in: [...byPayment.keys()] },
        status: 'canceled',
        canceledAt: { lt: new Date(now.getTime() - CHECK_OVERDUE_MS) },
      },
      orderBy: { canceledAt: 'asc' },
      take: limit,
      select: { id: true, participationId: true, eventId: true, canceledAt: true },
    });
    for (const p of overdue) {
      const job = byPayment.get(p.id)!;
      this.logger.error(
        {
          paymentId: p.id,
          participationId: p.participationId,
          eventId: p.eventId,
          canceledAt: p.canceledAt,
          job: job.status,
          runAt: job.runAt,
        },
        'payment_check_overdue',
      );
    }
    return overdue.map((p) => p.id);
  }

  /**
   * After the event (`pay_after_event`), in the caller's transaction with the
   * event locked: someone who was there and whose payment never ended. Whatever
   * job should have ended it is booked again if it is gone, so the provider is
   * asked before anything is decided; a payment that has already ended unpaid is
   * closed here.
   */
  async settleAttended(tx: Tx, participationId: string, payment: Payment | undefined) {
    const now = new Date();
    if (payment?.status === 'pending') {
      const job = await this.jobs.find(tx, 'pay_place_retry', payment.id);
      if (job?.status !== 'scheduled') await this.bookPlaceRetry(tx, payment.id, now, 0);
    } else if (payment?.status === 'requires_action') {
      const job = await this.jobs.find(tx, 'pay_action_timeout', payment.id);
      if (job?.status === 'scheduled') return;
      const last = (job?.payload as PaymentJobPayload | undefined)?.attempt ?? 0;
      await this.jobs.schedule(tx, 'pay_action_timeout', payment.id, now, {
        payload: { paymentId: payment.id, attempt: last + 1 },
      });
    } else if (!payment || ['failed', 'canceled'].includes(payment.status)) {
      await this.attendedUnpaid(tx, participationId);
    }
  }

  /**
   * The event is over and this person's payment did not go through: the host is
   * told, and so is the person, who may have left the page long before. When
   * the provider is to be asked again (`giveUp`), the person's notice says we're
   * still checking (`checkingPayments`), and the answer follows.
   */
  private async attendedUnpaid(tx: Tx, participationId: string) {
    await tx.participation.update({
      where: { id: participationId },
      data: { paymentState: 'capture_failed', holdFixBy: null },
    });
    await this.jobs.cancel(tx, 'pay_hold_fix', participationId);
    await this.notice(tx, participationId, 'not_charged_after');
    await this.notice(tx, participationId, 'capture_failed_host_after');
  }

  /**
   * Records what the provider says about a payment: from our own call, a webhook
   * or a refresh. Effects on the participation and the ledger happen only on a
   * real transition, so repeats change nothing.
   */
  async apply(
    paymentId: string,
    result: PaymentIntentResult,
    opts: { offSession?: boolean; away?: boolean } = {},
  ): Promise<Payment> {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayment(tx, paymentId);
      const next = nextPaymentStatus(p.status, result.status);
      const known = {
        providerPaymentIntentId: p.providerPaymentIntentId ?? (result.id || null),
        providerChargeId: result.chargeId ?? p.providerChargeId,
        captureBefore: result.captureBefore ?? p.captureBefore,
        feeCents: result.feeCents ?? p.feeCents,
      };

      if (!next) {
        // A hold that went through after we gave up on it: the spot was released
        // while the call was in flight (`canceled`), or the intent was confirmed
        // again from the client after it failed (`failed`; whether the provider
        // allows that is UNVERIFIED). A `failed` row is final and its spot is
        // gone or waits for a new card, so nothing will capture this hold:
        // cancel it at the provider, as a late capture is refunded.
        if (
          (p.status === 'canceled' || p.status === 'failed') &&
          (result.status === 'requires_capture' || result.status === 'requires_action')
        ) {
          // `held`: only `requires_capture` is a hold on the card. A late
          // `requires_action` (3-D Secure never finished) is cancelled too, but
          // nothing landed, so `answerCheck` must not say a hold went through.
          await this.outbox.add(
            tx,
            'payments.cancel',
            { type: 'payment', id: p.id },
            { paymentId: p.id, held: result.status === 'requires_capture' },
          );
        }
        return tx.payment.update({ where: { id: p.id }, data: known });
      }

      const now = new Date();
      const updated = await tx.payment.update({
        where: { id: p.id },
        data: {
          ...known,
          status: next,
          failureCode: result.failureCode ?? null,
          capturedAt: next === 'captured' ? now : undefined,
          canceledAt: next === 'canceled' ? now : undefined,
        },
      });
      const part = p.participation;
      // Holding a spot that can still be given back: not once the event is over.
      const stillIn = part.status === 'going' && !isOver(p.event);
      // Out of its 3-D Secure step, one way or another: the timeout has nothing to do.
      if (p.status === 'requires_action') await this.jobs.cancel(tx, 'pay_action_timeout', p.id);
      // Answered: nothing left to place again.
      if (p.status === 'pending' && placedOnSession(p)) {
        await this.jobs.cancel(tx, 'pay_place_retry', p.id);
      }
      if (p.status === 'pending' && !placedOnSession(p)) {
        await this.jobs.cancel(tx, 'pay_hold_retry', p.id);
      }

      if (!p.current) {
        // An earlier attempt. It says nothing about the spot, which the current
        // payment looks after.
        if (next === 'held') {
          // `held`: it landed, so the answer must not say it didn't (`answerCheck`).
          await this.outbox.add(
            tx,
            'payments.cancel',
            { type: 'payment', id: p.id },
            { paymentId: p.id, held: true },
          );
        }
        // Found after we had given up on it: refunded, as no spot stands behind it.
        if (next === 'captured') await this.postCapture(tx, p, updated, now);
        // A notice may have said we're still checking this earlier attempt (a
        // hold still being tried when the person left and joined again): this
        // can be its answer (review of #106, point 4).
        await this.answerCheck(tx, p.participationId);
        return updated;
      }

      switch (next) {
        case 'held':
          if (!stillIn || part.paymentState === 'released') {
            await this.outbox.add(
              tx,
              'payments.cancel',
              { type: 'payment', id: p.id },
              { paymentId: p.id, held: true },
            );
          } else if (
            ['committed', 'hold_pending', 'hold_failed'].includes(part.paymentState ?? '')
          ) {
            await tx.participation.update({
              where: { id: part.id },
              data: { paymentState: 'held', holdFixBy: null },
            });
            await this.jobs.cancel(tx, 'pay_hold_fix', part.id);
          }
          break;

        case 'captured': {
          const backed = await this.postCapture(tx, p, updated, now);
          if (backed && part.paymentState !== 'captured') {
            const over = inAtEnd(p.event, part);
            await tx.participation.update({
              where: { id: part.id },
              data: {
                paymentState: 'captured',
                holdFixBy: null,
                // Paid after the event ended: now they count as having gone (OQ-21).
                ...(over && part.status === 'going' && { status: 'attended' as const }),
              },
            });
            // "It's happening" is no longer true of an event that is over. For a
            // payment that was being checked, this is the answer: charged, kept.
            await this.notice(tx, part.id, over ? 'charged_after' : 'happening', {
              answers: p.status === 'canceled' ? [p.id] : undefined,
            });
          }
          // Found after we had given up on it: kept (above), or refunded with no
          // spot behind it.
          if (p.status === 'canceled') await this.answerCheck(tx, part.id);
          if (backed && captureMode(p) === 'automatic' && p.event.status === 'confirmed') {
            for (const hook of this.chargeHooks) await hook(tx, p);
          }
          break;
        }

        case 'failed':
          if (!awaits(p)) break;
          if (!stillIn) {
            await this.attendedUnpaid(tx, part.id);
            break;
          }
          if (opts.offSession !== false && !placedOnSession(p)) {
            await this.holdFailed(tx, p, now, { onSession: false });
            break;
          }
          // Placed on-session, from the request's own answer, a webhook recorded
          // before it, a 3-D Secure step that failed later, or a refresh. The
          // spot must come free even if the request never finishes (review of
          // #51), and there is no notice, since the person was on the page:
          // "fix your card" with a short deadline (the deadline already set,
          // for a new card); a request still running sees
          // `hold_failed` and gives the spot back at once with its 402 (short
          // notice), or keeps the deadline (a new card). On a confirmed event
          // the deadline counts from now (go/no-go has passed); `holdFailed`
          // releases the spot here instead when no usable window is left.
          // Found by a retry (`away`), the person may have left: they are told.
          await this.holdFailed(tx, p, now, {
            fixBy: part.holdFixBy ?? undefined,
            maxMs: ON_SESSION_FIX_MS,
            onSession: true,
            away: opts.away,
          });
          break;

        case 'canceled':
          if (!stillIn && awaits(p)) {
            await this.attendedUnpaid(tx, part.id);
            break;
          }
          // Cancelled before it paid while the spot waited for it: a 3-D Secure
          // step abandoned on the page (`actionTimedOut`). Nothing stands behind
          // the spot any more.
          if (
            stillIn &&
            part.paymentState === 'hold_pending' &&
            (p.status === 'requires_action' || p.status === 'pending')
          ) {
            await this.abandoned(tx, p, now);
            break;
          }
          // A hold that lapsed before go/no-go: the person needs a new one.
          if (
            stillIn &&
            part.paymentState === 'held' &&
            p.event.status === 'open' &&
            p.event.goNoGoAt &&
            p.event.goNoGoAt > now
          ) {
            await this.holdFailed(tx, p, now, { onSession: false });
          }
          break;

        case 'requires_action':
          // The person must finish 3-D Secure on the page. If they close it, no
          // provider event ever arrives, and the spot would wait for a payment
          // that never comes (on a confirmed event, until the event is over):
          // the timeout gives it back.
          if (awaits(p) && placedOnSession(p)) {
            await this.bookActionTimeout(tx, p.id, p.event.startsAt, now);
          }
          break;

        case 'pending':
          break;
      }
      // A hold being placed again (`pay_hold_retry`) counted as being checked
      // (`checkingPayments`): a notice sent meanwhile said we're still checking,
      // and this is its answer. Nothing to answer if none was sent.
      if (p.status === 'pending' && !placedOnSession(p)) await this.answerCheck(tx, part.id);
      return updated;
    });
  }

  private bookActionTimeout(tx: Tx, paymentId: string, startsAt: Date, now: Date, attempt = 0) {
    // Never past the start, unless it has started: then a later look is all there is.
    const later = now.getTime() + ACTION_TIMEOUT_MS;
    const at = startsAt > now ? Math.min(later, startsAt.getTime()) : later;
    return this.jobs.schedule(tx, 'pay_action_timeout', paymentId, new Date(at), {
      payload: { paymentId, attempt },
    });
  }

  /**
   * `pay_action_timeout`: an on-session payment still waits for its 3-D Secure
   * step. The provider is asked first. Still waiting: it is cancelled there,
   * and `apply` records the cancel and gives the spot back (`abandoned`). Paid
   * or failed meanwhile: that outcome is recorded instead, so a person who
   * finished the step keeps the spot. A success that lands after the spot went
   * back is a capture with no spot behind it, refunded in full (`postCapture`).
   * Every provider call here is made outside a transaction.
   *
   * Still processing, whether seen first or because the cancel was refused for
   * it: the payment's own event will say how it ended, and the job looks again.
   * That next look is booked before the provider is asked, so it also covers a
   * call that fails or a worker that dies; `apply` cancels it once the step is
   * over. It looks on after the event's start too, or a payment still
   * processing then would never be settled.
   *
   * The cancel has its own key, one per look: the provider replays a stored
   * refusal under the same key, which would otherwise answer the next look, or
   * the cancel of a hold once the spot is gone (`cancel`).
   */
  async actionTimedOut(paymentId: string, attempt = 0): Promise<void> {
    const provider = this.requireProvider();
    const intentId = await this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayment(tx, paymentId);
      if (!p.providerPaymentIntentId || p.status !== 'requires_action') return null;
      await this.bookActionTimeout(tx, p.id, p.event.startsAt, new Date(), attempt + 1);
      return p.providerPaymentIntentId;
    });
    if (!intentId) return;
    let seen = await provider.retrievePayment(intentId);
    if (seen.status === 'requires_action') {
      try {
        seen = await provider.cancelPayment(intentId, `cancel_timeout:${paymentId}:${attempt}`);
      } catch (error) {
        // It moved on between the two calls (a charge that succeeded, or is
        // being processed, cannot be cancelled): the provider's own state wins.
        if (!(error instanceof ProviderError)) throw error;
        seen = await provider.retrievePayment(intentId);
      }
    }
    await this.apply(paymentId, seen);
  }

  /**
   * The participation's current payment ended unpaid while the spot waited for
   * it (`hold_pending`). A new card for a failed hold goes back to "fix your
   * card" until the deadline already set. Otherwise the spot goes to the
   * waitlist, with a notice, since the person left the page. Once the event is
   * over there is no spot to give back.
   */
  private async abandoned(tx: Tx, p: LockedPayment, now: Date) {
    const part = p.participation;
    if (inAtEnd(p.event, part)) {
      await this.attendedUnpaid(tx, part.id);
      return;
    }
    const fixBy = part.holdFixBy;
    if (fixBy && usableWindow(p.event, fixBy, now, true)) {
      await this.holdFailed(tx, p, now, { fixBy, onSession: true });
      return;
    }
    await this.releaseSpot(tx, part.id, p.eventId, 'hold_fix_expired');
  }

  /** The spot goes, and the waitlist is offered it. */
  private async releaseSpot(
    tx: Tx,
    participationId: string,
    eventId: string,
    notice: PaymentNotice | null,
  ) {
    await this.release(tx, participationId, { freeSpot: true });
    if (notice) await this.notice(tx, participationId, notice);
    await this.spotOpened(tx, eventId);
  }

  /**
   * The ledger records every capture the provider reports, whoever it was for:
   * the money moved. One that no spot stands behind (the host cancelled while it
   * was in flight, or this is an earlier attempt) is logged as an error and
   * refunded in full; `capture()` refuses to cause one.
   */
  private async postCapture(
    tx: Tx,
    p: LockedPayment,
    updated: Payment,
    now: Date,
  ): Promise<boolean> {
    await this.ledger.post(tx, {
      kind: 'capture',
      eventId: p.eventId,
      externalId: updated.providerChargeId ?? updated.providerPaymentIntentId ?? undefined,
      idempotencyKey: `capture:${p.id}`,
      occurredAt: now,
      entries: capturePosting(p.eventId, p.amountCents, p.serviceFeeCents),
    });
    if (updated.feeCents) {
      await this.ledger.post(tx, {
        kind: 'fee',
        eventId: p.eventId,
        externalId: updated.providerChargeId ?? undefined,
        idempotencyKey: `fee:${p.id}`,
        occurredAt: now,
        entries: processingFeePosting(updated.feeCents),
      });
    }
    const part = p.participation;
    const expected =
      p.current &&
      hasSpot(p.event, part) &&
      ['committed', 'hold_pending', 'held', 'hold_failed', 'captured'].includes(
        part.paymentState ?? '',
      );
    if (!expected) {
      this.logger.error(
        {
          paymentId: p.id,
          participationId: part.id,
          eventId: p.eventId,
          current: p.current,
          eventStatus: p.event.status,
          participationStatus: part.status,
          paymentState: part.paymentState,
        },
        'payment_captured_without_spot',
      );
      for (const hook of this.unbackedCaptureHooks) await hook(tx, { ...p, ...updated });
    }
    return expected;
  }

  /**
   * Screen 4.7: the spot is kept until the deadline, then released.
   * - Before go/no-go the deadline is never past it (`holdFixDeadline`).
   * - On a confirmed event go/no-go has passed, so an on-session failure (a
   *   late joiner or a waitlist offer) counts its short deadline from now,
   *   never past the start: a new card is a new charge (`fixCard`). Capping it
   *   at go/no-go, as before, wrote a deadline already past.
   * - A window that cannot be used (a deadline already past or about to be:
   *   go/no-go or the start is due) is not offered: the spot goes now. So the
   *   person is never shown "Update it by" a time they cannot meet, `fixCard`
   *   never answers `fix_window_closed` for a state just written, and no job
   *   releases the spot before a request still running gives its answer.
   * Notices go only to someone who was not on the page: "fix your card" when
   * the spot is kept, "spot released" when it goes.
   */
  private async holdFailed(
    tx: Tx,
    p: LockedPayment,
    now: Date,
    opts: { fixBy?: Date; maxMs?: number; onSession: boolean; away?: boolean },
  ) {
    const part = p.participation;
    const holdFixBy =
      opts.fixBy ??
      (p.event.status === 'open'
        ? holdFixDeadline(p.event.goNoGoAt ?? now, now, opts.maxMs)
        : holdFixDeadline(p.event.startsAt, now, opts.maxMs));
    // `away`: an on-session payment whose answer came from a retry, after the
    // person may have left the page. They hear of it like anyone off the page.
    const told = !opts.onSession || opts.away;
    if (!usableWindow(p.event, holdFixBy, now, opts.onSession)) {
      const notice = !told ? null : opts.onSession ? 'declined_released' : 'hold_fix_expired';
      await this.releaseSpot(tx, part.id, p.eventId, notice);
      return;
    }
    await tx.participation.update({
      where: { id: part.id },
      data: { paymentState: 'hold_failed', holdFixBy },
    });
    await this.jobs.schedule(tx, 'pay_hold_fix', part.id, holdFixBy, {
      payload: { participationId: part.id },
    });
    if (told) await this.notice(tx, part.id, 'hold_failed');
  }

  /** Reads the PaymentIntent again (after 3-D Secure in the browser, or when a webhook is late). */
  async refresh(paymentId: string): Promise<Payment | null> {
    const provider = this.requireProvider();
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p?.providerPaymentIntentId) return p;
    return this.apply(p.id, await provider.retrievePayment(p.providerPaymentIntentId));
  }

  // -------------------------------------------------------------------------
  // Capture and release
  // -------------------------------------------------------------------------

  /**
   * Captures a hold, but only for a spot that still stands: the event is
   * confirmed, the person is going with the hold in place, and this is their
   * current payment. A capture message that arrives after any of that changed
   * (the host cancelled, the person left and came back on a new payment) charges
   * nobody. Leaving refuses while a capture is on its way, but a cancelled event
   * (`PaidEvents.onCancelled`: the host, moderation or account deletion) and a
   * deleted account (`PaidCommit.leaveOnAccountDeletion`) are never refused, so
   * the spot can still go between this check and the provider call. A capture
   * that lands after that is recorded as one with no spot behind it and
   * refunded in full (`postCapture`, `Refunds.captureWithoutSpot`).
   *
   * An idempotency conflict (another copy of this message is capturing right
   * now) is not a refusal: `ProviderUnknownOutcome` is let through and the
   * queue retries under the same key.
   */
  async capture(paymentId: string): Promise<'captured' | 'failed' | 'skipped'> {
    const provider = this.requireProvider();
    const p = await this.prisma.$transaction(async (tx) => {
      const exists = await tx.payment.count({ where: { id: paymentId } });
      if (!exists) return null;
      const row = await this.lockPayment(tx, paymentId);
      if (row.status !== 'held' || !row.providerPaymentIntentId) return null;
      const standing =
        row.current &&
        hasSpot(row.event, row.participation) &&
        row.participation.paymentState === 'held';
      if (!standing) {
        this.logger.warn(
          {
            paymentId: row.id,
            eventStatus: row.event.status,
            current: row.current,
            participationStatus: row.participation.status,
            paymentState: row.participation.paymentState,
          },
          'payment_capture_skipped',
        );
        return null;
      }
      return row;
    });
    if (!p?.providerPaymentIntentId) return 'skipped';
    let result: PaymentIntentResult;
    try {
      result = await provider.capturePayment(p.providerPaymentIntentId, `capture:${p.id}`);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      await this.captureFailed(p.id, error.code);
      return 'failed';
    }
    const after = await this.apply(p.id, result);
    return after.status === 'captured' ? 'captured' : 'skipped';
  }

  /**
   * A capture that fails after the event is confirmed (an expired hold, a
   * reversed authorisation) does not undo the confirmation. The person's spot is
   * released and offered to the waitlist, and the host sees the shortfall
   * (payments.md, proposed rule; recorded as an assumption). Once the event is
   * over there is no spot to give back: the person keeps their status (`going`:
   * not counted as having gone, OQ-21), and only the host is told.
   */
  private async captureFailed(paymentId: string, code: string) {
    await this.prisma.$transaction(async (tx) => {
      const p = await this.lockPayment(tx, paymentId);
      if (p.status !== 'held') return;
      await tx.payment.update({
        where: { id: p.id },
        data: { status: 'failed', failureCode: code },
      });
      const part = p.participation;
      if (!p.current || part.paymentState !== 'held') return;
      if (inAtEnd(p.event, part)) {
        await tx.participation.update({
          where: { id: part.id },
          data: { paymentState: 'capture_failed' },
        });
        await this.notice(tx, part.id, 'not_charged_after');
        await this.notice(tx, part.id, 'capture_failed_host_after');
        return;
      }
      if (part.status !== 'going') return;
      await tx.participation.update({
        where: { id: part.id },
        data: { status: 'cancelled', cancelledAt: new Date(), paymentState: 'capture_failed' },
      });
      await tx.$executeRaw`UPDATE events SET committed_count = committed_count - 1 WHERE id = ${p.eventId}::uuid AND committed_count > 0`;
      await this.notice(tx, part.id, 'capture_failed');
      await this.notice(tx, part.id, 'capture_failed_host');
      await this.spotOpened(tx, p.eventId);
    });
  }

  /**
   * Cancels a hold at the provider (or marks a row that never reached it).
   *
   * The provider may refuse because the payment is processing just then, and it
   * replays a stored refusal under a key it has seen (UNVERIFIED for Stripe). So
   * no key is used for long: refused, but cancellable when read back, it is asked
   * again at once under a key for that state, and if that is refused too (the
   * payment moved between the read and the cancel), or it is still processing,
   * `pay_cancel_retry` looks again later under a key of its own (`look`).
   */
  async cancel(paymentId: string, look = 0): Promise<void> {
    const provider = this.requireProvider();
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) return;
    if (!p.providerPaymentIntentId) {
      await this.cancelUnplaced(p, look);
      return;
    }
    if (p.status === 'captured') return;
    if (p.status === 'failed') {
      // Only a hold placed after the row failed (confirmed again) is left to cancel.
      const seen = await provider.retrievePayment(p.providerPaymentIntentId);
      if (!CANCELLABLE.includes(seen.status)) return;
    }
    const key = look ? `cancel:${p.id}:look${look}` : `cancel:${p.id}`;
    let seen = await this.tryCancel(p.providerPaymentIntentId, key);
    if (!look && CANCELLABLE.includes(seen.status)) {
      seen = await this.tryCancel(p.providerPaymentIntentId, `${key}:${seen.status}`);
    }
    if (CANCELLABLE.includes(seen.status) || seen.status === 'processing') {
      // Not recorded: `apply` would only ask for this same cancel again.
      const afterMs = seen.status === 'processing' ? ACTION_TIMEOUT_MS : PLACE_RETRY_MS;
      await this.bookCancelRetry(p.id, look, afterMs);
      return;
    }
    // Cancelled, already captured or already gone: the provider's own state wins.
    await this.apply(p.id, seen);
  }

  /** Cancels an intent and returns what it is now: refused, it is read back. */
  private async tryCancel(intentId: string, key: string): Promise<PaymentIntentResult> {
    const provider = this.requireProvider();
    try {
      return await provider.cancelPayment(intentId, key);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      return provider.retrievePayment(intentId);
    }
  }

  /** Always a look no earlier one used, so its key has no stored answer. */
  private async bookCancelRetry(paymentId: string, look: number, afterMs: number) {
    await this.prisma.$transaction(async (tx) => {
      const job = await this.jobs.find(tx, 'pay_cancel_retry', paymentId);
      const prev = job?.payload as PaymentJobPayload | undefined;
      const attempt = Math.max(prev?.attempt ?? 0, look) + 1;
      // A new request to cancel (`look` 0) counts its looks from one again; the
      // keys still never repeat (`attempt`).
      const looks = look ? (prev?.looks ?? prev?.attempt ?? look) + 1 : 1;
      if (looks > CANCEL_MAX_LOOKS) {
        this.logger.error({ paymentId, attempt: attempt - 1 }, 'payment_cancel_given_up');
        return;
      }
      this.logger.warn({ paymentId, attempt }, 'payment_cancel_refused');
      await this.jobs.schedule(tx, 'pay_cancel_retry', paymentId, new Date(Date.now() + afterMs), {
        payload: { paymentId, attempt, looks },
      });
    });
  }

  /**
   * A row with no intent recorded: the call was never made, or its answer was
   * lost. Marked first, so nothing places it now, then the provider is asked.
   * Found, `apply` deals with it as with any payment that lands on a cancelled
   * row: a hold is cancelled, a charge with no spot behind it is refunded. A call
   * may still be on its way, so it is asked about once more a day later.
   */
  private async cancelUnplaced(p: Payment, look: number): Promise<void> {
    if (p.status === 'pending') {
      const marked = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.payment.updateMany({
          where: { id: p.id, status: 'pending', providerPaymentIntentId: null },
          data: { status: 'canceled', canceledAt: new Date() },
        });
        if (count) await this.bookRecheck(tx, p.id, UNPLACED_RECHECK_MS);
        return count > 0;
      });
      // Answered in between: `apply` saw that the spot was gone and dealt with it.
      if (!marked) return;
    } else if (p.status !== 'canceled') {
      return;
    }
    const found = await this.findPlaced(p);
    if (!found) return;
    await this.apply(p.id, found);
    if (found.status === 'processing') await this.bookCancelRetry(p.id, look, ACTION_TIMEOUT_MS);
  }

  /**
   * Releases a person's money (and, with `freeSpot`, their spot) in the caller's
   * transaction: open payments are cancelled through the outbox.
   */
  async release(tx: Tx, participationId: string, opts: { freeSpot: boolean }) {
    const part = await tx.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { event: { select: { status: true } } },
    });
    const now = new Date();
    // Once the event is over there is no spot to free: someone still `going`
    // then was in when it ended (`inAtEnd`), and stays so.
    const freeSpot = opts.freeSpot && part.status === 'going' && !isOver(part.event);
    await tx.participation.update({
      where: { id: part.id },
      data: {
        paymentState: 'released',
        holdFixBy: null,
        ...(freeSpot && { status: 'cancelled', cancelledAt: now }),
      },
    });
    // Nothing left to fix: the "fix your card" deadline goes with the spot.
    await this.jobs.cancel(tx, 'pay_hold_fix', part.id);
    if (freeSpot) {
      await tx.$executeRaw`UPDATE events SET committed_count = committed_count - 1 WHERE id = ${part.eventId}::uuid AND committed_count > 0`;
    }
    const open = await tx.payment.findMany({
      where: { participationId, status: { in: OPEN_PAYMENT } },
    });
    for (const p of open) {
      await this.outbox.add(
        tx,
        'payments.cancel',
        { type: 'payment', id: p.id },
        { paymentId: p.id },
      );
    }
    await this.jobs.cancel(tx, 'pay_hold_fix', participationId);
  }

  /** A paid spot opened up: the waitlist (screen 4.8) offers it to the next person. */
  async spotOpened(tx: Tx, eventId: string): Promise<void> {
    for (const hook of this.spotHooks) await hook(tx, eventId);
  }
}
