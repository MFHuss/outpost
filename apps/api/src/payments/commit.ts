import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { openSpots } from '../events/event-view.js';
import type { PaymentState, User } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { CardsService } from './cards.js';
import { fromWaitlist, isOver, PaymentEngine } from './engine.js';
import {
  assertLeaveExpected,
  FREE_LEAVE,
  leaveExpectationSent,
  noteWithoutFigures,
  type LeaveExpectation,
} from './leave-expectation.js';
import { keptServiceFees, Refunds } from './refunds.js';
import { holdWindowOpen } from './timeline.js';
import { offerEndsAt, Waitlist } from './waitlist.js';

/** The event row as ParticipationService locks it, with the paid columns. */
export interface PaidEventRow {
  id: string;
  status: string;
  all_in_price_cents: number;
  price_cents: number;
  go_no_go_at: Date | null;
  starts_at: Date;
  committed_count: number;
  max_spots: number;
}

export type PaidCommitResult =
  | {
      paid: true;
      status: 'waitlisted';
      /** Offered a spot in this same request: theirs to take until then. */
      offerExpiresAt?: Date;
    }
  | {
      /**
       * `join_changed`, decided after offers that ran out were ended and passed
       * on. The caller commits that (and nothing else of the join), then refuses.
       */
      paid: true;
      status: 'changed';
      waitlist: boolean;
      amountCents: number;
    }
  | {
      paid: true;
      status: 'going';
      paymentState: PaymentState;
      /** Short notice or a confirmed event: a hold or charge to place after the commit. */
      placeNow?: string;
    };

/** What the screen showed when the person pressed join (JoinEventDto). */
export interface JoinExpectation {
  expectWaitlist?: boolean;
  expectedAmountCents?: number;
}

/**
 * A paid join sends both expectation fields or neither (older clients). One on
 * its own would check only half of what the screen showed, so it is refused
 * with 400 `join_expectation_incomplete` before anything is read or written.
 * Returns whether there is an expectation to check.
 */
export function assertExpectationComplete(
  input: JoinExpectation,
): input is Required<JoinExpectation> {
  const waitlistSent = input.expectWaitlist !== undefined;
  const amountSent = input.expectedAmountCents !== undefined;
  if (waitlistSent !== amountSent) {
    throw new BadRequestException({
      code: 'join_expectation_incomplete',
      message: 'Send expectWaitlist and expectedAmountCents together, or neither.',
    });
  }
  return waitlistSent;
}

/**
 * Refuses a paid join that no longer matches what the person was shown: they
 * pressed "Join the waitlist" and a spot is free now (joining would charge
 * them), or they were shown an amount and joining now charges another one or
 * puts them on the waitlist. 409 `join_changed` carries what is true now, so the
 * screen can show it and ask again. Nothing is given or sent: the caller's
 * transaction rolls back. A join with neither field (older clients) is not
 * checked; one with only one of them is refused (`assertExpectationComplete`).
 */
export function assertExpected(
  input: JoinExpectation,
  now: { waitlist: boolean; amountCents: number },
): void {
  if (expectationDiffers(input, now)) throw joinChanged(now);
}

/** True when the join has an expectation and `now` is not it (`assertExpected`). */
export function expectationDiffers(
  input: JoinExpectation,
  now: { waitlist: boolean; amountCents: number },
): boolean {
  if (!assertExpectationComplete(input)) return false;
  return now.waitlist !== input.expectWaitlist || input.expectedAmountCents !== now.amountCents;
}

function joinChanged(now: { waitlist: boolean; amountCents: number }) {
  return new ConflictException({
    code: 'join_changed',
    waitlist: now.waitlist,
    amountCents: now.amountCents,
  });
}

export type PaidJoinOutcome =
  | {
      status: 'waitlisted';
      /** A spot was offered to them at once (screen 4.8): theirs to take until then. */
      offerExpiresAt?: Date;
    }
  | {
      status: 'going';
      paymentState: PaymentState;
      /** 3-D Secure: the browser finishes it with this, then calls refresh. */
      action?: { paymentId: string; clientSecret: string };
    };

/**
 * "Count me in" on a paid event (screen 4.2). Runs inside the join transaction,
 * after the capacity check: the spot is taken, the card is recorded, and the
 * all-in price is frozen. Nobody is charged here. When the hold window is
 * already open (short notice) or the event is confirmed, a hold or charge is
 * placed straight after the commit, while the person is on the page
 * (data-model.md, "Who may change state": the one sanctioned overlap).
 *
 * A full event puts the person on the waitlist instead (screen 4.8); taking an
 * offered spot is the same call.
 */
@Injectable()
export class PaidCommit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PaymentEngine,
    private readonly cards: CardsService,
    private readonly waitlist: Waitlist,
    private readonly refunds: Refunds,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(PaidCommit.name);
  }

  async commit(
    tx: Tx,
    event: PaidEventRow,
    user: User,
    input: JoinExpectation & { paymentMethodId?: string },
    ctx: {
      attendanceVisibility: 'friends' | 'quiet' | 'public';
      invitedByUserId: string | null;
      takeSpot: () => Promise<void>;
    },
  ): Promise<PaidCommitResult> {
    assertExpectationComplete(input);
    this.engine.requireProvider();
    if (!event.go_no_go_at) throw new ConflictException({ code: 'event_not_joinable' });
    const card = await this.cards.forCommit(tx, user, input.paymentMethodId);
    const existing = await tx.participation.findUnique({
      where: { eventId_userId: { eventId: event.id, userId: user.id } },
    });
    if (existing?.status === 'going') {
      return { paid: true, status: 'going', paymentState: existing.paymentState ?? 'committed' };
    }
    const amountCents = await this.joinPrice(tx, event, existing?.id);

    // One clock for ending offers, the holds and the commit below.
    const now = new Date();
    // What the card showed (`spots.open`): every offer not yet ended holds its
    // spot (`holdsOffer`), run out or not, and the person holding one may take
    // it. Checked before anything is written or ended, so a refusal leaves the
    // event as it was and the card still agrees with the next try.
    const toWaitlistAsShown = async (mine: typeof existing) =>
      !this.waitlist.hasOffer(mine) &&
      openSpots(
        event.committed_count,
        event.max_spots,
        await this.waitlist.openOffers(tx, event.id, mine?.id),
      ) === 0;
    const joinWaitlist = () =>
      this.waitlist.add(tx, {
        eventId: event.id,
        userId: user.id,
        amountCents,
        paymentMethodId: card.id,
        attendanceVisibility: ctx.attendanceVisibility,
        invitedByUserId: ctx.invitedByUserId,
      });
    let mine = existing;
    let toWaitlist = await toWaitlistAsShown(mine);
    assertExpected(input, { waitlist: toWaitlist, amountCents });
    // What the button was: "Join the waitlist", or a spot to pay for.
    const askedForWaitlist = toWaitlist;
    let addedFirst = false;

    // Anyone without an offer: offers that ran out end now and their spots go
    // down the line in order, so a join never takes a spot someone on the
    // waitlist is owed, whether or not the expiry job ran. Someone joining the
    // waitlist is put on it first while offers can still be made, so a spot that
    // frees up reaches them in turn (perhaps at once). In the last hour no offer
    // is made, so they are not added first: a spot that frees up then is free,
    // and they are asked whether they want it (review of #93, point a).
    if (!this.waitlist.hasOffer(mine)) {
      if (
        toWaitlist &&
        existing?.status !== 'waitlisted' &&
        offerEndsAt(event.starts_at, now) !== null
      ) {
        mine = await joinWaitlist();
        addedFirst = true;
      }
      await this.waitlist.spotOpened(tx, event.id, {
        now,
        // Taking a free spot: offered it in turn, but not told "a spot is yours" (point d).
        taking: toWaitlist ? undefined : mine?.id,
      });
      mine = mine && (await tx.participation.findUnique({ where: { id: mine.id } }));
      toWaitlist = await toWaitlistAsShown(mine);
    }
    const offer = this.waitlist.hasOffer(mine);

    if (addedFirst || (askedForWaitlist && offer)) {
      // On the waitlist, as asked. Nothing is charged, even when a spot was
      // offered to them in the same request (point b): the offer is theirs to take.
      if (!addedFirst) {
        await tx.participation.update({
          where: { id: mine!.id },
          data: { paymentMethodId: card.id, attendanceVisibility: ctx.attendanceVisibility },
        });
      }
      return {
        paid: true,
        status: 'waitlisted',
        ...(offer && { offerExpiresAt: mine!.offerExpiresAt! }),
      };
    }
    if (expectationDiffers(input, { waitlist: toWaitlist, amountCents })) {
      // The spot shown went to someone ahead of them in line, or a spot they did
      // not see is free now. Nothing is charged; the offers passed on above stay
      // passed on (point c), so the next try sees what is true now.
      return { paid: true, status: 'changed', waitlist: toWaitlist, amountCents };
    }

    if (toWaitlist) {
      if (mine?.status === 'waitlisted') {
        await tx.participation.update({
          where: { id: mine.id },
          data: { paymentMethodId: card.id, attendanceVisibility: ctx.attendanceVisibility },
        });
      } else {
        await joinWaitlist();
      }
      return { paid: true, status: 'waitlisted' };
    }
    if (offer) await this.waitlist.accepted(tx, mine!.id);

    await ctx.takeSpot();
    const chargeNow = event.status === 'confirmed';
    const holdNow = !chargeNow && holdWindowOpen(event.go_no_go_at, now);
    const fields = {
      status: 'going' as const,
      committedAt: now,
      cancelledAt: null,
      paymentState: chargeNow || holdNow ? ('hold_pending' as const) : ('committed' as const),
      amountCents,
      paymentMethodId: card.id,
      holdFixBy: null,
      waitlistPosition: null,
      offerExpiresAt: null,
      // Already the stricter of the old row's and the settings' value
      // (stricterVisibility, in the join): coming back keeps "go quietly" (B059).
      attendanceVisibility: ctx.attendanceVisibility,
    };
    const p = await tx.participation.upsert({
      where: { eventId_userId: { eventId: event.id, userId: user.id } },
      update: fields,
      create: {
        eventId: event.id,
        userId: user.id,
        invitedByUserId: ctx.invitedByUserId,
        ...fields,
      },
    });
    if (!chargeNow && !holdNow) return { paid: true, status: 'going', paymentState: 'committed' };
    // A charge for an offered spot refills a leaver's (`Refunds.refilled`).
    const payment = await this.engine.newPayment(tx, p, chargeNow ? 'automatic' : 'manual', {
      onSession: true,
      fromWaitlist: offer,
    });
    return { paid: true, status: 'going', paymentState: 'hold_pending', placeNow: payment.id };
  }

  /**
   * What joining charges (payments.md, "Leaving and rejoining"): the all-in
   * price, or the host's price alone while a service fee from an earlier
   * payment by the same person for this event is kept. A fee is only ever kept
   * after go/no-go (leaving before it charges nothing), and a fee refunded in
   * full is not kept, so then the all-in price applies again.
   */
  async joinPrice(
    db: Tx | PrismaService,
    event: Pick<PaidEventRow, 'all_in_price_cents' | 'price_cents'>,
    participationId: string | undefined,
  ) {
    if (!participationId) return event.all_in_price_cents;
    const kept = await keptServiceFees(db, participationId);
    return kept.length > 0 ? event.price_cents : event.all_in_price_cents;
  }

  /**
   * After the join transaction committed: place the short-notice hold or the
   * charge on-session. A decline gives the spot back straight away (the person
   * is here and can try another card), unlike an off-session failure, which
   * keeps the spot for 24 hours.
   */
  async afterCommit(result: PaidCommitResult): Promise<PaidJoinOutcome> {
    // Refused after the offers that ran out were passed on, which stays done.
    if (result.status === 'changed') throw joinChanged(result);
    if (result.status === 'waitlisted') {
      return { status: 'waitlisted', offerExpiresAt: result.offerExpiresAt };
    }
    if (!result.placeNow) return { status: 'going', paymentState: result.paymentState };
    const payment = await this.engine.executeOnSession(result.placeNow);
    if (!payment) return { status: 'going', paymentState: result.paymentState };
    if (payment.status === 'failed') {
      // Checked again under the lock: a `failed` row can still become `captured`
      // (the provider's webhook reports the charge went through after all), and
      // then the person keeps the spot they paid for. Otherwise this is a
      // decline, and the answer is 402 whoever gave the spot back:
      // - still in "fix your card" (recording the failure, here or from a
      //   webhook recorded first, left a short deadline, review of #51): the
      //   person is here, so the spot goes back now (review of #49);
      // - already released: recording the failure did it (the deadline would
      //   have been too close to offer), in the same transaction, so no job
      //   ran in between and no other notice was sent.
      const declined = await this.prisma.$transaction(async (tx) => {
        const p = await this.engine.lockPayment(tx, payment.id);
        if (p.status !== 'failed' || !p.current) return false;
        const part = p.participation;
        if (part.status === 'cancelled' && part.paymentState === 'released') return true;
        if (
          part.status !== 'going' ||
          isOver(p.event) ||
          !['hold_pending', 'hold_failed'].includes(part.paymentState ?? '')
        ) {
          return false;
        }
        await this.engine.release(tx, payment.participationId, { freeSpot: true });
        await this.engine.spotOpened(tx, payment.eventId);
        return true;
      });
      if (!declined) return this.outcome(payment.participationId);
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
    if (part.status === 'waitlisted') {
      return { status: 'waitlisted', offerExpiresAt: part.offerExpiresAt ?? undefined };
    }
    const latest = part.payments[0];
    const provider = this.engine.requireProvider();
    let action: { paymentId: string; clientSecret: string } | undefined;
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
      // Over: a spot still `going` then is settled after the event, not fixed.
      if (!part || part.status !== 'going' || !part.paymentState || isOver(part.event)) {
        throw new NotFoundException({ code: 'not_participating' });
      }
      if (part.paymentState !== 'hold_failed') {
        throw new ConflictException({ code: 'nothing_to_fix' });
      }
      if (part.holdFixBy && part.holdFixBy <= new Date()) {
        throw new ConflictException({ code: 'fix_window_closed' });
      }
      const card = await this.cards.forCommit(tx, user, paymentMethodId);
      const updated = await tx.participation.update({
        where: { id: part.id },
        data: { paymentMethodId: card.id, paymentState: 'hold_pending' },
      });
      const mode = part.event.status === 'confirmed' ? 'automatic' : 'manual';
      // A new card for an offered spot still pays for that spot.
      const failed = await this.engine.currentPayment(tx, part.id);
      const offered = !!failed && fromWaitlist(failed);
      return (
        await this.engine.newPayment(tx, updated, mode, { onSession: true, fromWaitlist: offered })
      ).id;
    });
    const payment = await this.engine.executeOnSession(paymentId);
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
   * Screen 4.9, in the leave transaction (event row locked). Before go/no-go
   * it's free: the hold (if any) is released and the spot offered on. After it,
   * the refund policy applies, unless the payment took nothing and none of it is
   * on its way (a declined card, an unfinished 3-D Secure step): that is free too.
   * `expected` is what the leave sheet showed; leaving that would now do
   * anything else is refused with nothing changed (`assertLeaveExpected`). A
   * capture still on its way is refused as before (`payment_in_progress`).
   */
  async leave(tx: Tx, eventStatus: string, participationId: string, expected?: LeaveExpectation) {
    noteWithoutFigures(this.logger, 'leave', eventStatus, leaveExpectationSent(expected ?? {}));
    if (
      eventStatus === 'open' ||
      (eventStatus === 'confirmed' && (await this.refunds.leavesForFree(tx, participationId)))
    ) {
      assertLeaveExpected(expected, FREE_LEAVE);
      const part = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
      await this.engine.release(tx, participationId, { freeSpot: true });
      await this.engine.spotOpened(tx, part.eventId);
      return;
    }
    if (eventStatus !== 'confirmed') throw new ConflictException({ code: 'event_not_open' });
    await this.refunds.attendeeCancelled(tx, participationId, expected);
  }

  leaveWaitlist(tx: Tx, participationId: string) {
    return this.waitlist.leave(tx, participationId);
  }

  /**
   * The person was suspended: their spots on paid events that haven't started go,
   * exactly as if they had deleted their account (`leaveOnAccountDeletion`).
   * Otherwise they would count towards the minimum and be charged for something
   * they cannot open. The caller has locked the events and set the status, so a
   * freed spot is not offered back to them.
   */
  async leaveOnSuspension(tx: Tx, participationId: string) {
    this.logger.info({ participationId }, 'paid_spot_account_suspended');
    await this.leaveOnAccountDeletion(tx, participationId);
  }

  /**
   * The person deleted their account (screen 9.8) while going to, or waiting
   * for, a paid event that hasn't started. This cannot be refused, so unlike
   * leaving it works at any point. Takes the event's row lock itself.
   * - On the waitlist: they leave it.
   * - Nothing charged yet (before go/no-go, or a hold or charge still on its
   *   way after it): everything open is released and the spot offered on. A
   *   capture still queued finds the person gone and charges nobody; a charge
   *   already at the provider is recorded and refunded in full
   *   (`Refunds.captureWithoutSpot`).
   * - Already charged: as for anyone who leaves after go/no-go, the refund
   *   policy applies (`Refunds.attendeeCancelled`).
   */
  async leaveOnAccountDeletion(tx: Tx, participationId: string) {
    const ref = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${ref.eventId}::uuid FOR UPDATE`;
    const part = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
    if (part.status === 'waitlisted') {
      await this.waitlist.leave(tx, part.id);
      return;
    }
    if (part.status !== 'going') return;
    const event = await tx.event.findUniqueOrThrow({
      where: { id: part.eventId },
      select: { status: true },
    });
    const log = {
      participationId: part.id,
      eventId: part.eventId,
      eventStatus: event.status,
      paymentState: part.paymentState,
    };
    if (!['open', 'confirmed'].includes(event.status)) {
      // The event is over or was cancelled: its own refunds and releases already
      // ran and stand (a `refunded` state must not become `released`). Only the
      // spot goes. Except just after "not enough people": the worker releases
      // people in batches and may not have reached this one, so their hold is
      // released here.
      if (
        event.status === 'not_happening' &&
        ['committed', 'hold_pending', 'held', 'hold_failed'].includes(part.paymentState ?? '')
      ) {
        await this.engine.release(tx, part.id, { freeSpot: true });
        return;
      }
      await tx.participation.update({
        where: { id: part.id },
        data: { status: 'cancelled', cancelledAt: new Date() },
      });
      this.logger.info({ ...log, outcome: 'left_ended_event' }, 'paid_spot_account_deleted');
      return;
    }
    const current = await this.engine.currentPayment(tx, part.id);
    if (part.paymentState === 'captured' && current?.status === 'captured') {
      const refund = await this.refunds.attendeeCancelled(tx, part.id);
      // Someone who was charged: a person may need to answer for the money later.
      this.logger.info(
        {
          ...log,
          outcome: 'refund_policy',
          paymentId: current.id,
          paidCents: current.amountCents,
          refundCents: refund.refundCents,
          waitsForRefill: refund.waitsForRefill,
        },
        'paid_spot_account_deleted',
      );
      return;
    }
    await this.engine.release(tx, part.id, { freeSpot: true });
    await this.engine.spotOpened(tx, part.eventId);
    this.logger.info(
      { ...log, outcome: 'released', paymentId: current?.id, paymentStatus: current?.status },
      'paid_spot_account_deleted',
    );
  }
}
