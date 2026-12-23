import { Injectable, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Participation, Payment } from '../generated/prisma/client.js';
import { purgePrivatePlaces } from '../events/private-place.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { JobScheduler } from '../platform/jobs.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { VendorBookings } from '../vendors/vendor-bookings.js';
import { NewerWorkerNeeded } from '../worker/newer-worker.js';
import { CardsService } from './cards.js';
import { captureMode, isOver, PaymentEngine } from './engine.js';
import {
  JOB_EARLY_MS,
  PaymentJobs,
  type PaymentJobKind,
  type PaymentJobPayload,
} from './payment-jobs.js';
import { Payouts } from './payouts.js';
import { Refunds } from './refunds.js';
import { Waitlist } from './waitlist.js';

/** A handler for payment jobs added by later parts of M3 (refunds, waitlist, payouts, reconciliation). */
export type PaymentJobHandler = (job: {
  id: string;
  kind: PaymentJobKind;
  eventId: string | null;
  payload: PaymentJobPayload;
  runAt: Date;
}) => Promise<void>;

/**
 * How many people one transaction of the hold window or go/no-go handles. Each
 * takes several statements, an event can have 500 spots, and a transaction
 * that runs past its timeout rolls everything back, the same way on every retry.
 */
export const PEOPLE_PER_TX = 50;
/** For those transactions: well above what a batch takes, instead of Prisma's 5 seconds. */
const BATCH_TX = { timeout: 30_000 };
/** When the rest of the people are picked up if the worker died part way. */
const RESUME_MS = 2 * 60_000;
/** How long after the event its unfinished payments are looked at: late answers are in by then. */
const AFTER_EVENT_MS = 15 * 60_000;
/**
 * Go/no-go while holds are still being tried because the provider did not
 * answer (D003): it looks again this much later, but never decides closer to
 * the start than `GO_NO_GO_LATEST_MS`.
 */
export const GO_NO_GO_WAIT_MS = 15 * 60_000;
export const GO_NO_GO_LATEST_MS = 3600_000;

interface LockedPaidEvent {
  id: string;
  status: string;
  min_spots: number;
  go_no_go_at: Date | null;
  starts_at: Date;
  ends_at: Date;
  all_in_price_cents: number;
}

/** The hold go/no-go counts and captures: the person's current payment (the latest attempt), still held. */
function currentHold(p: Participation & { payments: Payment[] }) {
  return p.paymentState === 'held' && p.payments[0]?.status === 'held' ? p.payments[0] : null;
}

/**
 * A payment the provider never answered: no call reached it, or every answer
 * was lost (an outage). Nothing says the person's card is at fault.
 */
function unanswered(p: Payment | undefined) {
  return p?.status === 'pending' && !p.providerPaymentIntentId;
}

/**
 * The worker side of payments: every `payments.*` message lands here. Each
 * handler re-reads state under a lock and does nothing if its transition
 * already happened, so SQS redelivery and the relay publishing twice are safe
 * without relying on processed_messages.
 */
@Injectable()
export class PaymentsWorker {
  /** Smaller in tests. */
  peoplePerTx = PEOPLE_PER_TX;
  private readonly jobHandlers = new Map<PaymentJobKind, PaymentJobHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PaymentEngine,
    private readonly outbox: OutboxService,
    private readonly logger: PinoLogger,
    private readonly refunds: Refunds,
    private readonly waitlist: Waitlist,
    private readonly payouts: Payouts,
    private readonly jobs: PaymentJobs,
    private readonly vendorBookings: VendorBookings,
    private readonly cards: CardsService,
    @Optional() private readonly eventJobs?: JobScheduler,
  ) {
    logger.setContext(PaymentsWorker.name);
    this.jobHandlers.set('pay_hold_window', (j) => this.holdWindow(j.eventId!));
    this.jobHandlers.set('pay_go_no_go', async (j) => {
      await this.goNoGo(j.eventId!);
    });
    this.jobHandlers.set('pay_hold_fix', (j) => this.holdFixExpired(j.payload.participationId!));
    this.jobHandlers.set('pay_action_timeout', (j) =>
      this.engine.actionTimedOut(j.payload.paymentId!, j.payload.attempt),
    );
    this.jobHandlers.set('pay_place_retry', (j) =>
      this.engine.retryPlacement(j.payload.paymentId!),
    );
    this.jobHandlers.set('pay_hold_retry', (j) => this.engine.retryHold(j.payload.paymentId!));
    this.jobHandlers.set('pay_refund_retry', (j) =>
      this.refunds.retry(j.payload.refundId!, j.payload.retrySince),
    );
    this.jobHandlers.set('pay_place_recheck', (j) =>
      this.engine.recheckUnplaced(j.payload.paymentId!),
    );
    this.jobHandlers.set('pay_cancel_retry', (j) =>
      this.engine.cancel(j.payload.paymentId!, j.payload.attempt),
    );
    this.jobHandlers.set('pay_refund_check', (j) =>
      this.refunds.lateSuccess(j.payload.refundId!, j.payload.attempt),
    );
    this.jobHandlers.set('pay_detach_card', (j) => this.cards.detachDeleted(j.payload));
    this.jobHandlers.set('pay_after_event', (j) => this.afterEvent(j.eventId!));
    this.jobHandlers.set('pay_offer_expiry', (j) =>
      this.waitlist.offerExpired(j.payload.participationId!),
    );
    this.jobHandlers.set('pay_refill_settle', (j) => this.refunds.settleRefills(j.eventId!));
    this.jobHandlers.set('pay_payout_early', (j) => this.payouts.early(j.eventId!));
    this.jobHandlers.set('pay_payout_final', (j) =>
      this.payouts.final(j.eventId!, {
        earlyWaits: j.payload.earlyWaits,
        withheldCents: j.payload.withheldCents,
      }),
    );
  }

  onJob(kind: PaymentJobKind, handler: PaymentJobHandler) {
    this.jobHandlers.set(kind, handler);
  }

  async jobDue(jobId: string) {
    const job = await this.prisma.scheduledJob.findUnique({ where: { id: jobId } });
    if (!job) return;
    // Cancelled, or booked again for later since this message was sent (a
    // redelivered message would otherwise run it early, with the new payload).
    if (
      job.status === 'cancelled' ||
      (job.status === 'scheduled' && job.runAt.getTime() > Date.now() + JOB_EARLY_MS)
    ) {
      this.logger.info({ jobId, kind: job.kind, status: job.status }, 'Payment job not due');
      return;
    }
    const handler = this.jobHandlers.get(job.kind as PaymentJobKind);
    // A kind added by a newer build (F005): left on the queue for a worker on it.
    if (!handler) throw new NewerWorkerNeeded(`payment job kind ${job.kind}`);
    await handler({
      id: job.id,
      kind: job.kind as PaymentJobKind,
      eventId: job.eventId,
      payload: job.payload as PaymentJobPayload,
      runAt: job.runAt,
    });
  }

  placeHold(paymentId: string) {
    return this.engine.execute(paymentId, { offSession: true });
  }

  capture(paymentId: string) {
    return this.engine.capture(paymentId);
  }

  recoverTransfer(transferId: string) {
    return this.payouts.recover(transferId);
  }

  refund(refundId: string) {
    return this.refunds.execute(refundId);
  }

  cancel(paymentId: string) {
    return this.engine.cancel(paymentId);
  }

  private async lockEvent(tx: Tx, eventId: string) {
    const [event] = await tx.$queryRaw<LockedPaidEvent[]>`
      SELECT id, status, min_spots, go_no_go_at, starts_at, ends_at, all_in_price_cents
      FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
    return event;
  }

  /**
   * Books the job again before work that takes more than one transaction, in
   * the first of them, and `work` cancels it when it is through. A worker that
   * dies part way leaves the rest to it, whatever happens to its queue message.
   * Booked however close the start is: a decided event must be finished even if
   * it has begun meanwhile.
   */
  private async resumeLater(
    tx: Tx,
    kind: 'pay_hold_window' | 'pay_go_no_go',
    event: LockedPaidEvent,
  ) {
    const at = new Date(Date.now() + RESUME_MS);
    await this.jobs.schedule(tx, kind, event.id, at, { eventId: event.id });
  }

  private finished(kind: 'pay_hold_window' | 'pay_go_no_go', eventId: string) {
    return this.prisma.$transaction((tx) => this.jobs.cancel(tx, kind, eventId));
  }

  /**
   * Three days before go/no-go (payments.md): one hold per committed person, each
   * its own message so one slow or failing card doesn't hold up the rest. People
   * are taken in batches, each its own transaction: whoever is still `committed`
   * is who is left, so a retry or a second copy of the message carries on.
   */
  async holdWindow(eventId: string) {
    for (let first = true; ; first = false) {
      const taken = await this.prisma.$transaction(async (tx) => {
        const event = await this.lockEvent(tx, eventId);
        if (!event || event.status !== 'open' || event.all_in_price_cents <= 0) return null;
        const waiting = await tx.participation.findMany({
          where: { eventId, status: 'going', paymentState: 'committed' },
          orderBy: { id: 'asc' },
          take: this.peoplePerTx,
        });
        if (first && waiting.length === this.peoplePerTx) {
          await this.resumeLater(tx, 'pay_hold_window', event);
        }
        for (const part of waiting) {
          const payment = await this.engine.newPayment(tx, part, 'manual');
          await tx.participation.update({
            where: { id: part.id },
            data: { paymentState: 'hold_pending' },
          });
          await this.outbox.add(
            tx,
            'payments.place_hold',
            { type: 'payment', id: payment.id },
            { paymentId: payment.id },
          );
          // Tries it again if the provider is down for longer than the queue retries.
          await this.engine.bookHoldRetry(tx, payment);
        }
        return waiting.length;
      }, BATCH_TX);
      // Called off or decided meanwhile: whoever did that released everyone.
      if (taken === null) return;
      if (taken < this.peoplePerTx) {
        if (!first) await this.finished('pay_hold_window', eventId);
        return;
      }
    }
  }

  /**
   * Go/no-go (payments.md; data-model.md): the minimum is checked against
   * successful holds, not commits. Met: confirm and capture every hold; anyone
   * without one loses their spot. Not met: nobody is charged.
   *
   * A hold counts only if it is the person's current payment and is still held.
   * An earlier attempt that is still waiting for its cancel (they left and came
   * back, or changed card) is never captured.
   *
   * The decision commits first, on its own, and stands; the people follow in
   * batches (`settleConfirmed`, `settleNotHappening`). Run again on an event that
   * was decided already, it finishes whatever is left and decides nothing.
   */
  async goNoGo(eventId: string): Promise<'confirmed' | 'not_happening' | 'skipped'> {
    const decision = await this.prisma.$transaction(async (tx) => {
      const event = await this.lockEvent(tx, eventId);
      if (!event || event.all_in_price_cents <= 0) return null;
      if (event.status === 'confirmed' || event.status === 'not_happening') {
        await this.resumeLater(tx, 'pay_go_no_go', event);
        return { outcome: event.status, decidedNow: false } as const;
      }
      if (event.status !== 'open') return null;
      if (await this.waitForHolds(tx, event)) return null;
      const people = await tx.participation.findMany({
        where: { eventId, status: 'going', paymentState: { in: ['held', 'captured'] } },
        include: { payments: { orderBy: { attempt: 'desc' }, take: 1 } },
      });
      const secured = people.filter((p) => currentHold(p) || p.paymentState === 'captured');
      await this.resumeLater(tx, 'pay_go_no_go', event);
      if (secured.length >= event.min_spots) {
        await tx.event.update({
          where: { id: eventId },
          data: { status: 'confirmed', confirmedAt: new Date() },
        });
        await this.payouts.afterConfirmed(tx, eventId);
        await this.bookAfterEvent(tx, event);
        await this.tellHosts(tx, eventId, true, secured.length);
        return { outcome: 'confirmed', decidedNow: true } as const;
      }
      await tx.event.update({ where: { id: eventId }, data: { status: 'not_happening' } });
      await this.eventJobs?.cancelEventJobs(tx, eventId);
      await this.waitlist.close(tx, eventId, 'waitlist_not_happening');
      // The host was told a private home address is deleted if the event does
      // not go ahead, as on a host cancel (`EventsService.cancel`). The arrival
      // note goes with it.
      await purgePrivatePlaces(tx, { eventId }, 'clear');
      await this.vendorBookings.onGoNoGo(tx, eventId, 'no_go');
      await this.tellHosts(tx, eventId, false, secured.length);
      return { outcome: 'not_happening', decidedNow: true } as const;
    }, BATCH_TX);
    if (!decision) return 'skipped';
    if (decision.outcome === 'confirmed') {
      await this.settleConfirmed(eventId);
      // After the releases, which change the count the venue's "go" email gives.
      // Safe to run again on a resumed job: only a `held` booking moves.
      await this.prisma.$transaction(async (tx) => {
        const event = await this.lockEvent(tx, eventId);
        if (event?.status === 'confirmed') await this.vendorBookings.onGoNoGo(tx, eventId, 'go');
      });
    } else await this.settleNotHappening(eventId);
    await this.finished('pay_go_no_go', eventId);
    return decision.decidedNow ? decision.outcome : 'skipped';
  }

  /**
   * The result, to the host and co-hosts. Queued in the transaction that decides,
   * so it goes out exactly when there is a decision, and a job run again adds none.
   */
  private tellHosts(tx: Tx, eventId: string, happening: boolean, peopleIn: number) {
    return this.outbox.add(
      tx,
      'notifications.go_no_go',
      { type: 'event', id: eventId },
      { eventId, happening, peopleIn },
    );
  }

  /**
   * Holds still being tried because the provider did not answer
   * (`pay_hold_retry`, D003). Deciding now would count those people as having
   * no working card, and could call off an event whose cards were all fine, so
   * go/no-go is booked again `GO_NO_GO_WAIT_MS` later instead. The tries end on
   * their own (`HOLD_RETRY_END_MS`), and so does the wait, which never runs
   * closer to the start than `GO_NO_GO_LATEST_MS`. Whoever is still untried
   * then has no hold and loses the spot, told the problem was ours
   * (`hold_unplaced`); the default is in open-questions.md. A try the job
   * runner has handed to the queue counts until its handler books the next one
   * (`PaymentEngine.holdsBeingTried`).
   */
  private async waitForHolds(tx: Tx, event: LockedPaidEvent): Promise<boolean> {
    const pending = await tx.payment.findMany({
      where: { eventId: event.id, status: 'pending' },
      select: { id: true, createdAt: true },
    });
    const trying = (await this.engine.holdsBeingTried(tx, pending)).size;
    if (!trying) return false;
    const next = Date.now() + GO_NO_GO_WAIT_MS;
    if (next > event.starts_at.getTime() - GO_NO_GO_LATEST_MS) return false;
    this.logger.warn({ eventId: event.id, holdsBeingTried: trying }, 'payment_go_no_go_waiting');
    await this.jobs.schedule(tx, 'pay_go_no_go', event.id, new Date(next), { eventId: event.id });
    return true;
  }

  /**
   * After "it's happening": captures every hold, and frees the spot of anyone
   * who had none by go/no-go. Each batch checks the event again under its lock:
   * if the host cancelled in between, `onCancelled` dealt with everyone. A hold
   * already captured or already sent for capture is safe to send again
   * (`PaymentEngine.capture`). Someone whose current payment is a charge joined,
   * or fixed their card, after the event was confirmed: not go/no-go's to judge.
   */
  private async settleConfirmed(eventId: string) {
    let after: string | undefined;
    do {
      after = await this.prisma.$transaction(async (tx) => {
        const event = await this.lockEvent(tx, eventId);
        if (event?.status !== 'confirmed') return undefined;
        const people = await tx.participation.findMany({
          where: {
            eventId,
            status: 'going',
            paymentState: { in: ['committed', 'hold_pending', 'held', 'hold_failed'] },
            ...(after && { id: { gt: after } }),
          },
          include: { payments: { orderBy: { attempt: 'desc' }, take: 1 } },
          orderBy: { id: 'asc' },
          take: this.peoplePerTx,
        });
        for (const p of people) {
          const pay = currentHold(p);
          if (pay) {
            await this.outbox.add(
              tx,
              'payments.capture',
              { type: 'payment', id: pay.id },
              { paymentId: pay.id },
            );
          } else if (!p.payments[0] || captureMode(p.payments[0]) === 'manual') {
            // No working card by go/no-go: the spot goes (screen 4.7, expired).
            // A hold the provider never answered says nothing about the card.
            await this.engine.release(tx, p.id, { freeSpot: true });
            const notice = unanswered(p.payments[0]) ? 'hold_unplaced' : 'hold_fix_expired';
            await this.engine.notice(tx, p.id, notice);
            await this.engine.spotOpened(tx, eventId);
          }
        }
        return people.length === this.peoplePerTx ? people.at(-1)!.id : undefined;
      }, BATCH_TX);
    } while (after);
  }

  /** After "not enough people": every hold is released and everyone is told, once (`released` marks it). */
  private async settleNotHappening(eventId: string) {
    let more = true;
    while (more) {
      more = await this.prisma.$transaction(async (tx) => {
        const event = await this.lockEvent(tx, eventId);
        if (event?.status !== 'not_happening') return false;
        const people = await tx.participation.findMany({
          where: {
            eventId,
            status: 'going',
            AND: [{ paymentState: { not: null } }, { paymentState: { not: 'released' } }],
          },
          orderBy: { id: 'asc' },
          take: this.peoplePerTx,
        });
        for (const p of people) {
          await this.engine.release(tx, p.id, { freeSpot: false });
          await this.engine.notice(tx, p.id, 'not_happening');
        }
        return people.length === this.peoplePerTx;
      }, BATCH_TX);
    }
  }

  private bookAfterEvent(tx: Tx, event: LockedPaidEvent) {
    const at = Math.max(Date.now(), event.ends_at.getTime()) + AFTER_EVENT_MS;
    return this.jobs.schedule(tx, 'pay_after_event', event.id, new Date(at), {
      eventId: event.id,
    });
  }

  /**
   * `pay_after_event`: the event is over, and nobody's payment may stay open
   * because of it. Most are settled by now; this catches someone who was in when
   * it ended while their payment had no answer, waited for a step, had failed,
   * or was held with its capture lost. They are still `going`: the completion
   * job marks only captured people `attended` (OQ-21), though `attended` is
   * read too, for rows completed before that rule. A held one is captured; the
   * others are asked about or closed (`PaymentEngine.settleAttended`), and the
   * host is told of any that did not pay. Running it again changes nothing.
   */
  async afterEvent(eventId: string) {
    let after: string | undefined;
    do {
      after = await this.prisma.$transaction(async (tx) => {
        const event = await this.lockEvent(tx, eventId);
        // The event moved, or its completion is late: looked at again after it.
        if (event?.status === 'confirmed') await this.bookAfterEvent(tx, event);
        if (event?.status !== 'completed') return undefined;
        const people = await tx.participation.findMany({
          where: {
            eventId,
            status: { in: ['going', 'attended'] },
            paymentState: { in: ['committed', 'hold_pending', 'held', 'hold_failed'] },
            ...(after && { id: { gt: after } }),
          },
          include: { payments: { orderBy: { attempt: 'desc' }, take: 1 } },
          orderBy: { id: 'asc' },
          take: this.peoplePerTx,
        });
        for (const p of people) {
          const pay = currentHold(p);
          if (!pay) {
            await this.engine.settleAttended(tx, p.id, p.payments[0]);
            continue;
          }
          await this.outbox.add(
            tx,
            'payments.capture',
            { type: 'payment', id: pay.id },
            { paymentId: pay.id },
          );
        }
        return people.length === this.peoplePerTx ? people.at(-1)!.id : undefined;
      }, BATCH_TX);
    } while (after);
  }

  /** The 24 hours to fix a card are up (screen 4.7). */
  async holdFixExpired(participationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const part = await tx.participation.findUnique({ where: { id: participationId } });
      if (!part) return;
      await this.lockEvent(tx, part.eventId);
      const fresh = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
      if (fresh.paymentState !== 'hold_failed' || fresh.status !== 'going') return;
      // Over: someone still `going` was in when it ended; `pay_after_event` settles them.
      if (isOver(await tx.event.findUniqueOrThrow({ where: { id: fresh.eventId } }))) return;
      if (fresh.holdFixBy && fresh.holdFixBy.getTime() > Date.now() + JOB_EARLY_MS) return;
      await this.engine.release(tx, fresh.id, { freeSpot: true });
      await this.engine.notice(tx, fresh.id, 'hold_fix_expired');
      await this.engine.spotOpened(tx, fresh.eventId);
    });
  }
}
