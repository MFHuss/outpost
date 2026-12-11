import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import type { Payment } from '../generated/prisma/client.js';
import type { PaymentNotice } from '../outbox/messages.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { capturePosting, Ledger, processingFeePosting } from './ledger.js';
import { PaymentJobs } from './payment-jobs.js';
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

/**
 * Every call that moves money goes through here (payments.md; ADR 0034). Each
 * method is safe to run twice: it reads the row, calls the provider with the
 * row's own idempotency key, and records the result under a row lock with
 * forward-only transitions (`nextPaymentStatus`). The provider is never called
 * inside a database transaction.
 */
@Injectable()
export class PaymentEngine {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly ledger: Ledger,
    private readonly jobs: PaymentJobs,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider | null,
  ) {}

  get enabled() {
    return this.provider !== null;
  }

  requireProvider(): PaymentProvider {
    if (!this.provider) throw new ServiceUnavailableException({ code: 'payments_off' });
    return this.provider;
  }

  /** A new payments row for a participation, in the caller's transaction. */
  async newPayment(
    tx: Tx,
    participation: { id: string; eventId: string; amountCents: number | null },
    mode: 'manual' | 'automatic',
  ) {
    const attempts = await tx.payment.count({ where: { participationId: participation.id } });
    const id = uuidv7();
    return tx.payment.create({
      data: {
        id,
        participationId: participation.id,
        eventId: participation.eventId,
        attempt: attempts + 1,
        idempotencyKey: `${mode === 'manual' ? 'hold' : 'charge'}:${id}`,
        amountCents: participation.amountCents ?? 0,
      },
    });
  }

  async notice(tx: Tx, participationId: string, notice: PaymentNotice) {
    await this.outbox.add(
      tx,
      'notifications.payment',
      { type: 'participation', id: participationId },
      { participationId, notice },
    );
  }

  private async lockPayment(tx: Tx, paymentId: string) {
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
    return tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { participation: true, event: true },
    });
  }

  // -------------------------------------------------------------------------
  // Holds and charges
  // -------------------------------------------------------------------------

  /**
   * Places the hold (or charge) for a pending row. `offSession` is false only for
   * the short-notice commit, while the person is on the page.
   */
  async execute(paymentId: string, opts: { offSession: boolean }): Promise<Payment | null> {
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
      // The provider answered "no" (a removed card, say): a failed payment, not a crash.
      if (!(error instanceof ProviderError)) throw error;
      result = { id: '', status: 'failed', amountCents: p.amountCents, failureCode: error.code };
    }
    return this.apply(p.id, result, opts);
  }

  /**
   * Records what the provider says about a payment: from our own call, a webhook
   * or a refresh. Effects on the participation and the ledger happen only on a
   * real transition, so repeats change nothing.
   */
  async apply(
    paymentId: string,
    result: PaymentIntentResult,
    opts: { offSession?: boolean } = {},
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
        // A hold that went through after we gave up on it (the spot was released
        // while the call was in flight): cancel it at the provider.
        if (
          p.status === 'canceled' &&
          (result.status === 'requires_capture' || result.status === 'requires_action')
        ) {
          await this.outbox.add(
            tx,
            'payments.cancel',
            { type: 'payment', id: p.id },
            { paymentId: p.id },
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
      const stillIn = part.status === 'going';

      switch (next) {
        case 'held':
          if (!stillIn || part.paymentState === 'released') {
            await this.outbox.add(
              tx,
              'payments.cancel',
              { type: 'payment', id: p.id },
              { paymentId: p.id },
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
          const fee = p.event.allInPriceCents - p.event.priceCents;
          await this.ledger.post(tx, {
            kind: 'capture',
            eventId: p.eventId,
            externalId: updated.providerChargeId ?? updated.providerPaymentIntentId ?? undefined,
            idempotencyKey: `capture:${p.id}`,
            occurredAt: now,
            entries: capturePosting(p.eventId, p.amountCents, Math.min(fee, p.amountCents)),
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
          if (
            ['committed', 'hold_pending', 'held', 'hold_failed'].includes(part.paymentState ?? '')
          ) {
            await tx.participation.update({
              where: { id: part.id },
              data: { paymentState: 'captured', holdFixBy: null },
            });
            await this.notice(tx, part.id, 'happening');
          }
          break;
        }

        case 'failed':
          // On-session (short notice) the request undoes the commit itself.
          if (opts.offSession !== false && stillIn && part.paymentState === 'hold_pending') {
            await this.holdFailed(tx, part.id, p.event.goNoGoAt ?? now, now);
          }
          break;

        case 'canceled':
          // A hold that lapsed before go/no-go: the person needs a new one.
          if (
            stillIn &&
            part.paymentState === 'held' &&
            p.event.status === 'open' &&
            p.event.goNoGoAt &&
            p.event.goNoGoAt > now
          ) {
            await this.holdFailed(tx, part.id, p.event.goNoGoAt, now);
          }
          break;

        case 'requires_action':
        case 'pending':
          break;
      }
      return updated;
    });
  }

  /** Screen 4.7: the spot is kept until the deadline, then released. */
  private async holdFailed(tx: Tx, participationId: string, goNoGo: Date, now: Date) {
    const holdFixBy = holdFixDeadline(goNoGo, now);
    await tx.participation.update({
      where: { id: participationId },
      data: { paymentState: 'hold_failed', holdFixBy },
    });
    await this.jobs.schedule(tx, 'pay_hold_fix', participationId, holdFixBy, {
      payload: { participationId },
    });
    await this.notice(tx, participationId, 'hold_failed');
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

  async capture(paymentId: string): Promise<'captured' | 'failed' | 'skipped'> {
    const provider = this.requireProvider();
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p || p.status === 'captured') return 'skipped';
    if (p.status !== 'held' || !p.providerPaymentIntentId) return 'skipped';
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
   * (payments.md, proposed rule; recorded as an assumption).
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

  /** Cancels a hold at the provider (or marks a row that never reached it). */
  async cancel(paymentId: string): Promise<void> {
    const provider = this.requireProvider();
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p) return;
    if (!p.providerPaymentIntentId) {
      if (p.status === 'pending') {
        await this.prisma.payment.updateMany({
          where: { id: p.id, status: 'pending' },
          data: { status: 'canceled', canceledAt: new Date() },
        });
      }
      return;
    }
    if (p.status === 'captured' || p.status === 'failed') return;
    try {
      await this.apply(
        p.id,
        await provider.cancelPayment(p.providerPaymentIntentId, `cancel:${p.id}`),
      );
    } catch (error) {
      // Already captured or already gone: the provider's own state wins.
      if (!(error instanceof ProviderError)) throw error;
      await this.apply(p.id, await provider.retrievePayment(p.providerPaymentIntentId));
    }
  }

  /**
   * Releases a person's money (and, with `freeSpot`, their spot) in the caller's
   * transaction: open payments are cancelled through the outbox.
   */
  async release(tx: Tx, participationId: string, opts: { freeSpot: boolean }) {
    const part = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
    const now = new Date();
    await tx.participation.update({
      where: { id: part.id },
      data: {
        paymentState: 'released',
        holdFixBy: null,
        ...(opts.freeSpot && part.status === 'going' && { status: 'cancelled', cancelledAt: now }),
      },
    });
    if (opts.freeSpot && part.status === 'going') {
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

  /**
   * A paid spot opened up. The waitlist (screen 4.8) picks it up; until the
   * waitlist is built this is where it would hook in.
   */
  async spotOpened(_tx: Tx, _eventId: string): Promise<void> {}
}
