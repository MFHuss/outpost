import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PaymentState, User } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { CardsService } from './cards.js';
import { PaymentEngine } from './engine.js';
import { holdWindowOpen } from './timeline.js';

/** The event row as ParticipationService locks it, with the paid columns. */
export interface PaidEventRow {
  id: string;
  status: string;
  all_in_price_cents: number;
  go_no_go_at: Date | null;
}

export interface PaidCommitResult {
  status: 'going';
  paymentState: PaymentState;
  /** Short notice or a confirmed event: a hold or charge to place after the commit. */
  placeNow?: string;
}

export interface PaidJoinOutcome {
  status: 'going';
  paymentState: PaymentState;
  /** 3-D Secure: the browser finishes it with this, then calls refresh. */
  action?: { paymentId: string; clientSecret: string };
}

/**
 * "Count me in" on a paid event (screen 4.2). Runs inside the join transaction,
 * after the capacity check: the spot is taken, the card is recorded, and the
 * all-in price is frozen. Nobody is charged here. When the hold window is
 * already open (short notice) or the event is confirmed, a hold or charge is
 * placed straight after the commit, while the person is on the page
 * (data-model.md, "Who may change state": the one sanctioned overlap).
 */
@Injectable()
export class PaidCommit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PaymentEngine,
    private readonly cards: CardsService,
  ) {}

  async commit(
    tx: Tx,
    event: PaidEventRow,
    user: User,
    input: { paymentMethodId?: string },
    ctx: {
      attendanceVisibility: 'friends' | 'quiet' | 'public';
      invitedByUserId: string | null;
      takeSpot: () => Promise<void>;
    },
  ): Promise<PaidCommitResult> {
    this.engine.requireProvider();
    if (!event.go_no_go_at) throw new ConflictException({ code: 'event_not_joinable' });
    const card = await this.cards.forCommit(tx, user, input.paymentMethodId);
    const existing = await tx.participation.findUnique({
      where: { eventId_userId: { eventId: event.id, userId: user.id } },
    });
    if (existing?.status === 'going') {
      return { status: 'going', paymentState: existing.paymentState ?? 'committed' };
    }
    await ctx.takeSpot();
    const now = new Date();
    const chargeNow = event.status === 'confirmed';
    const holdNow = !chargeNow && holdWindowOpen(event.go_no_go_at, now);
    const fields = {
      status: 'going' as const,
      committedAt: now,
      cancelledAt: null,
      paymentState: chargeNow || holdNow ? ('hold_pending' as const) : ('committed' as const),
      amountCents: event.all_in_price_cents,
      paymentMethodId: card.id,
      holdFixBy: null,
      waitlistPosition: null,
      offerExpiresAt: null,
    };
    const p = await tx.participation.upsert({
      where: { eventId_userId: { eventId: event.id, userId: user.id } },
      update: fields,
      create: {
        eventId: event.id,
        userId: user.id,
        attendanceVisibility: ctx.attendanceVisibility,
        invitedByUserId: ctx.invitedByUserId,
        ...fields,
      },
    });
    if (!chargeNow && !holdNow) return { status: 'going', paymentState: 'committed' };
    const payment = await this.engine.newPayment(tx, p, chargeNow ? 'automatic' : 'manual');
    return { status: 'going', paymentState: 'hold_pending', placeNow: payment.id };
  }

  /**
   * After the join transaction committed: place the short-notice hold or the
   * charge on-session. A decline gives the spot back straight away (the person
   * is here and can try another card), unlike an off-session failure, which
   * keeps the spot for 24 hours.
   */
  async afterCommit(result: PaidCommitResult): Promise<PaidJoinOutcome> {
    if (!result.placeNow) return { status: 'going', paymentState: result.paymentState };
    const payment = await this.engine.execute(result.placeNow, { offSession: false });
    if (!payment) return { status: 'going', paymentState: result.paymentState };
    if (payment.status === 'failed') {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM events WHERE id = ${payment.eventId}::uuid FOR UPDATE`;
        await this.engine.release(tx, payment.participationId, { freeSpot: true });
        await this.engine.spotOpened(tx, payment.eventId);
      });
      throw new HttpException(
        { code: 'card_declined', reason: payment.failureCode ?? 'card_declined' },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return this.outcome(payment.participationId);
  }

  async outcome(participationId: string): Promise<PaidJoinOutcome> {
    const part = await this.prisma.participation.findUniqueOrThrow({
      where: { id: participationId },
      include: { payments: { orderBy: { attempt: 'desc' }, take: 1 } },
    });
    const latest = part.payments[0];
    const provider = this.engine.requireProvider();
    let action: PaidJoinOutcome['action'];
    if (latest?.status === 'requires_action' && latest.providerPaymentIntentId) {
      const pi = await provider.retrievePayment(latest.providerPaymentIntentId);
      if (pi.clientSecret) action = { paymentId: latest.id, clientSecret: pi.clientSecret };
    }
    return { status: 'going', paymentState: part.paymentState ?? 'committed', action };
  }

  /**
   * Screen 4.7: a new card for a failed hold, before the deadline. A fresh
   * payments row (attempt 2, 3...) with its own idempotency key, placed while
   * the person is here.
   */
  async fixCard(user: User, eventId: string, paymentMethodId: string): Promise<PaidJoinOutcome> {
    const paymentId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
      const part = await tx.participation.findUnique({
        where: { eventId_userId: { eventId, userId: user.id } },
        include: { event: true },
      });
      if (!part || part.status !== 'going' || !part.paymentState) {
        throw new NotFoundException({ code: 'not_participating' });
      }
      if (part.paymentState !== 'hold_failed')
        throw new ConflictException({ code: 'nothing_to_fix' });
      if (part.holdFixBy && part.holdFixBy <= new Date()) {
        throw new ConflictException({ code: 'fix_window_closed' });
      }
      const card = await this.cards.forCommit(tx, user, paymentMethodId);
      const updated = await tx.participation.update({
        where: { id: part.id },
        data: { paymentMethodId: card.id, paymentState: 'hold_pending' },
      });
      const mode = part.event.status === 'confirmed' ? 'automatic' : 'manual';
      return (await this.engine.newPayment(tx, updated, mode)).id;
    });
    const payment = await this.engine.execute(paymentId, { offSession: false });
    if (payment?.status === 'failed') {
      // Back to "fix your card", with the same deadline.
      await this.prisma.participation.updateMany({
        where: { id: payment.participationId, paymentState: 'hold_pending' },
        data: { paymentState: 'hold_failed' },
      });
      throw new HttpException(
        { code: 'card_declined', reason: payment.failureCode ?? 'card_declined' },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return this.outcome(payment!.participationId);
  }

  /**
   * Screen 4.9 before go/no-go: free, the hold (if any) is released and the
   * spot goes back. After go/no-go the refund policy applies (refunds.ts).
   */
  async leaveBeforeGoNoGo(tx: Tx, participationId: string) {
    await this.engine.release(tx, participationId, { freeSpot: true });
  }

  /**
   * The person deleted their account (screen 9.8) while going to a paid event
   * that hasn't started. This cannot be refused, so unlike leaving it works at
   * any point. Takes the event's row lock itself.
   * - Nothing charged yet (before go/no-go, or a hold or charge still on its
   *   way after it): everything open is released and the spot goes back. A
   *   capture still queued finds the person gone and charges nobody; a charge
   *   already at the provider is recorded as a capture with no spot behind it.
   * - Already charged: the spot goes back and the payment stands, as for
   *   someone who leaves after go/no-go. Refunds under the event's policy arrive
   *   with the refunds part of M3.
   */
  async leaveOnAccountDeletion(tx: Tx, participationId: string) {
    const ref = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${ref.eventId}::uuid FOR UPDATE`;
    const part = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
    if (part.status !== 'going') return;
    if (part.paymentState === 'captured') {
      await tx.participation.update({
        where: { id: part.id },
        data: { status: 'cancelled', cancelledAt: new Date() },
      });
      await tx.$executeRaw`UPDATE events SET committed_count = committed_count - 1 WHERE id = ${part.eventId}::uuid AND committed_count > 0`;
    } else {
      await this.engine.release(tx, part.id, { freeSpot: true });
    }
    await this.engine.spotOpened(tx, part.eventId);
  }
}
