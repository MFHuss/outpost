import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ENV, type Env } from '../config/env.js';
import { OFFER_HELD_WHERE } from '../events/event-view.js';
import type { Event, RefundPolicy } from '../generated/prisma/client.js';
import type { Tx } from '../prisma/prisma.service.js';
import { isOver, PaymentEngine } from './engine.js';
import {
  assertCancelExpected,
  cancelExpectationSent,
  noteWithoutFigures,
  type CancelExpectation,
} from './leave-expectation.js';
import { PaymentJobs } from './payment-jobs.js';
import { Payouts } from './payouts.js';
import { hostCancelRefunds, Refunds } from './refunds.js';
import { allInPriceCents } from './pricing.js';
import { GO_NO_GO_DEFAULT_HOURS, goNoGoAt, HOUR_MS } from './timeline.js';
import { Waitlist } from './waitlist.js';

export interface PaidInput {
  priceCents?: number;
  refundPolicy?: RefundPolicy;
  goNoGoHoursBefore?: number;
  repeat?: string;
  visibility?: string;
}

/**
 * The paid-event rules the events module calls at create, edit, publish and
 * cancel (ADR 0030). Kept here so EventsService only gains a line at each step.
 */
@Injectable()
export class PaidEvents {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly engine: PaymentEngine,
    private readonly jobs: PaymentJobs,
    private readonly refunds: Refunds,
    private readonly payouts: Payouts,
    private readonly waitlist: Waitlist,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(PaidEvents.name);
  }

  /**
   * Screen 5.11, under the event lock: refuses the host's cancel (409 `cancel_changed`) when it
   * would now refund other people or another amount than the sheet showed.
   */
  async checkCancel(tx: Tx, eventId: string, eventStatus: string, expected: CancelExpectation) {
    noteWithoutFigures(this.logger, 'cancel', eventStatus, cancelExpectationSent(expected));
    assertCancelExpected(expected, await this.cancelImpact(tx, eventId));
  }

  /** Columns for a new event (or a draft being edited). Free events get zeros. */
  fields(input: PaidInput, startsAt: Date, current?: Event) {
    const price = input.priceCents ?? current?.priceCents ?? 0;
    if (price <= 0) {
      return {
        priceCents: 0,
        feeBps: 0,
        allInPriceCents: 0,
        refundPolicy: 'none' as const,
        goNoGoAt: null,
      };
    }
    if (!this.engine.enabled) throw new ServiceUnavailableException({ code: 'payments_off' });
    if (input.repeat && input.repeat !== 'none')
      throw new BadRequestException({ code: 'paid_no_repeat' });
    if ((input.visibility ?? current?.visibility) === 'approval') {
      throw new BadRequestException({ code: 'paid_no_approval' });
    }
    const feeBps = current?.feeBps || this.env.PAYMENTS_SERVICE_FEE_BPS;
    const hours =
      input.goNoGoHoursBefore ??
      (current?.goNoGoAt
        ? Math.round((current.startsAt.getTime() - current.goNoGoAt.getTime()) / HOUR_MS)
        : GO_NO_GO_DEFAULT_HOURS);
    return {
      priceCents: price,
      feeBps,
      allInPriceCents: allInPriceCents(price, feeBps),
      refundPolicy: input.refundPolicy ?? current?.refundPolicy ?? 'none',
      goNoGoAt: goNoGoAt(startsAt, hours),
    };
  }

  /** Price, refund policy and timing are fixed once a paid event is published (ADR 0030). */
  assertEditable(
    event: Event,
    input: PaidInput & { startsAt?: string; durationMinutes?: number; minSpots?: number },
  ) {
    if (event.status === 'draft') return;
    const paid = event.allInPriceCents > 0;
    const touchesTerms =
      input.priceCents !== undefined ||
      input.refundPolicy !== undefined ||
      input.goNoGoHoursBefore !== undefined;
    if (touchesTerms && (paid || (input.priceCents ?? 0) > 0)) {
      throw new ConflictException({ code: 'paid_terms_locked' });
    }
    // The edit form sends the start with every save; only a moved start is refused.
    if (
      paid &&
      input.startsAt &&
      Math.floor(new Date(input.startsAt).getTime() / 60_000) !==
        Math.floor(event.startsAt.getTime() / 60_000)
    ) {
      throw new ConflictException({ code: 'paid_terms_locked' });
    }
    // The minimum decides whether people are charged, so it is part of what they
    // agreed to when they joined. Compared, because the edit form sends it back
    // unchanged. The caller holds the event's lock, so nobody joins in between.
    if (
      paid &&
      event.committedCount > 0 &&
      input.minSpots !== undefined &&
      input.minSpots !== event.minSpots
    ) {
      throw new ConflictException({ code: 'paid_terms_locked' });
    }
    if (paid && input.visibility === 'approval') {
      throw new BadRequestException({ code: 'paid_no_approval' });
    }
  }

  /**
   * An open waitlist offer holds a spot for someone told it is theirs, so a
   * lower maximum must leave room for the spots taken plus those offers. The
   * host can lower it further once the offers are taken or run out (two hours
   * at most). An offer that ran out still counts until it is ended, since it
   * can still be taken (`Waitlist.hasOffer`). The caller holds the event's
   * lock. The error names the date, for a series edit.
   */
  async assertMaxCoversOffers(tx: Tx, event: Event, maxSpots: number) {
    if (maxSpots >= event.maxSpots) return;
    const offers = await tx.participation.count({
      where: { eventId: event.id, ...OFFER_HELD_WHERE },
    });
    if (offers > 0 && maxSpots < event.committedCount + offers) {
      throw new ConflictException({
        code: 'max_below_offers',
        offers,
        startsAt: event.startsAt.toISOString(),
      });
    }
  }

  /** Publishing a paid event needs payments on and a host who can be paid (screen 5.4 links to 9.6). */
  async assertPublishable(tx: Tx, event: Event) {
    if (event.allInPriceCents <= 0) return;
    if (!this.engine.enabled) throw new ServiceUnavailableException({ code: 'payments_off' });
    const account = await tx.paymentAccount.findUnique({ where: { userId: event.hostUserId } });
    if (!account?.payoutsEnabled) throw new ConflictException({ code: 'payout_account_required' });
    if (!event.goNoGoAt || event.goNoGoAt.getTime() <= Date.now() + 60_000) {
      throw new BadRequestException({ code: 'go_no_go_passed' });
    }
  }

  /**
   * After an edit is written, in its transaction: more spots are offered to the
   * waitlist, as any other spot that opens. `before` is the event as it was.
   */
  async onUpdated(tx: Tx, before: Event, maxSpots: number) {
    if (before.allInPriceCents <= 0 || maxSpots <= before.maxSpots) return;
    await this.waitlist.spotOpened(tx, before.id);
  }

  async onPublished(tx: Tx, event: Event) {
    if (event.allInPriceCents <= 0 || !event.goNoGoAt) return;
    await this.jobs.scheduleEvent(tx, { id: event.id, goNoGoAt: event.goNoGoAt });
  }

  /**
   * Every way a paid event ends early goes through here, in the transaction
   * that sets it to `cancelled_by_host`: the host cancels (screen 5.11), a
   * moderator removes the event, the host is suspended, or the host deletes
   * their account. None of these is refused for payments, so this never
   * throws. It takes the event's row lock itself (the lock every payment
   * result is recorded under).
   *
   * Holds are released; anyone still in who was charged gets everything back,
   * the service fee included, and anyone who left gets the rest of the host's
   * price (payments.md, refund policy); the waitlist and its offers close.
   *
   * On a confirmed event some captures, or a late joiner's charge, may still be
   * on their way. Those people are released here like any other hold. A queued
   * capture then finds the event cancelled and charges nobody
   * (`PaymentEngine.capture`). One already at the provider is recorded when it
   * lands and refunded in full straight away (`Refunds.captureWithoutSpot`).
   */
  async onCancelled(tx: Tx, event: Pick<Event, 'id' | 'allInPriceCents'>) {
    if (event.allInPriceCents <= 0) return;
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${event.id}::uuid FOR UPDATE`;
    await this.jobs.cancelEvent(tx, event.id);
    await this.refunds.hostCancelled(tx, event.id);
    await this.payouts.onHostCancelled(tx, event.id);
    const people = await tx.participation.findMany({
      where: {
        eventId: event.id,
        paymentState: { in: ['committed', 'hold_pending', 'held', 'hold_failed'] },
        status: 'going',
      },
    });
    for (const p of people) await this.engine.release(tx, p.id, { freeSpot: false });
    await this.waitlist.close(tx, event.id, 'waitlist_event_cancelled');
  }

  /** Of these participations, the ones with a payment still being checked, for the host's list. */
  async checkingPayments(tx: Tx, participationIds: string[]): Promise<Set<string>> {
    return new Set((await this.engine.checkingPayments(tx, participationIds)).keys());
  }

  /** Screen 5.11: who would be refunded, and how much, if the host cancels now. */
  async cancelImpact(tx: Tx, eventId: string) {
    // An event that is over can't be cancelled; the spots still `going` on it
    // are people whose payment was not captured when it ended (OQ-21), not
    // spots a cancel would release.
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { status: true } });
    if (event && isOver(event)) return { refunded: 0, refundCents: 0, released: 0 };
    // What `Refunds.hostCancelled` would write: everyone still going, the fees
    // kept for rejoiners, the leavers waiting for a refill, and what the policy
    // did not give the others who left.
    const { refills, keptFees, charged, leavers } = await hostCancelRefunds(tx, eventId);
    const refundCents =
      charged.reduce((s, c) => s + Math.max(0, c.leftCents), 0) +
      keptFees.reduce((s, k) => s + k.keptCents, 0) +
      refills.reduce((s, r) => s + r.amountCents, 0) +
      leavers.reduce((s, l) => s + l.leftCents, 0);
    // People, not payments: a rejoiner may get something back on an earlier one too.
    const refunded = new Set([
      ...charged.map((c) => c.participationId),
      ...refills.map((r) => r.refund.payment.participationId),
      ...leavers.map((l) => l.payment.participationId),
    ]).size;
    const released = await tx.participation.count({
      where: {
        eventId,
        status: 'going',
        paymentState: { in: ['committed', 'hold_pending', 'held', 'hold_failed'] },
      },
    });
    return { refunded, refundCents, released };
  }
}
