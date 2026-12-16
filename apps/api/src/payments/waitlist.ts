import { Injectable } from '@nestjs/common';
import { holdsOffer, OFFER_HELD_WHERE } from '../events/event-view.js';
import type { Participation } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { PaymentEngine } from './engine.js';
import { PaymentJobs } from './payment-jobs.js';

/** Screen 4.8: "A spot opened. Yours for 2 hours." */
export const OFFER_MS = 2 * 3600_000;
/** No offers this close to the start: nobody can plan around them. */
export const OFFER_CUTOFF_MS = 3600_000;
/** An offer shorter than this isn't worth sending. */
const MIN_OFFER_MS = 15 * 60_000;

/**
 * When an offer made at `now` would run out, or null when it is too close to the start to
 * offer anything (the last hour, or an offer shorter than `MIN_OFFER_MS`).
 */
export function offerEndsAt(startsAt: Date, now: Date): Date | null {
  const expires = Math.min(now.getTime() + OFFER_MS, startsAt.getTime() - OFFER_CUTOFF_MS);
  return expires - now.getTime() < MIN_OFFER_MS ? null : new Date(expires);
}

/**
 * The waitlist for full paid events (screen 4.8; data-model.md, "Capacity and
 * concurrency"). People join it with a saved card. When a spot opens the next
 * person is offered it for a limited time, and the offered spot is held for
 * them: new joins count open offers as taken. Accepting is the ordinary commit
 * (`PaidCommit`), so a confirmed event charges straight away.
 */
@Injectable()
export class Waitlist {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PaymentEngine,
    private readonly jobs: PaymentJobs,
  ) {
    engine.onSpotOpened(async (tx, eventId) => {
      await this.spotOpened(tx, eventId);
    });
  }

  /** Offers not yet ended, which hold a spot each (OFFER_HELD_WHERE, as the event card counts). */
  openOffers(tx: Tx, eventId: string, exceptParticipationId?: string) {
    return tx.participation.count({
      where: {
        eventId,
        ...OFFER_HELD_WHERE,
        ...(exceptParticipationId && { id: { not: exceptParticipationId } }),
      },
    });
  }

  /**
   * True when this participation was offered a spot and the offer has not been
   * ended (`holdsOffer`, the rule the event card counts too). One that ran out a
   * moment ago still counts until something under the event's lock ends it
   * (`endRunOutOffers`, or its expiry job): nobody else was given that spot in
   * between, so taking it is taking the spot from the waitlist.
   */
  hasOffer(p: Pick<Participation, 'status' | 'offerExpiresAt'> | null) {
    return holdsOffer(p);
  }

  /**
   * Ends the offers that ran out by `now` (and those in `end`, whose expiry job
   * runs a little early), whether or not their job has run: those people leave
   * the list. The caller holds the event's lock, offers the spots on and tells
   * them (`spotOpened`). Returns who.
   */
  private async endRunOutOffers(tx: Tx, eventId: string, now: Date, end: string[]) {
    const ran = await tx.participation.findMany({
      where: {
        eventId,
        status: 'waitlisted',
        offerExpiresAt: { not: null },
        OR: [{ offerExpiresAt: { lte: now } }, { id: { in: end } }],
      },
      select: { id: true },
      orderBy: { offerExpiresAt: 'asc' },
    });
    for (const p of ran) {
      await tx.participation.update({
        where: { id: p.id },
        data: { status: 'cancelled', cancelledAt: now, waitlistPosition: null },
      });
      await this.jobs.cancel(tx, 'pay_offer_expiry', p.id);
    }
    return ran.map((p) => p.id);
  }

  /** Joins the end of the waitlist, in the join transaction (event row locked). */
  async add(
    tx: Tx,
    data: {
      eventId: string;
      userId: string;
      amountCents: number;
      paymentMethodId: string;
      attendanceVisibility: 'friends' | 'quiet' | 'public';
      invitedByUserId: string | null;
    },
  ) {
    const last = await tx.participation.aggregate({
      where: { eventId: data.eventId, status: 'waitlisted' },
      _max: { waitlistPosition: true },
    });
    const fields = {
      status: 'waitlisted' as const,
      waitlistPosition: (last._max.waitlistPosition ?? 0) + 1,
      offerExpiresAt: null,
      amountCents: data.amountCents,
      paymentMethodId: data.paymentMethodId,
      cancelledAt: null,
      // The caller's value is already the stricter of the old row's and the
      // settings' (stricterVisibility): coming back keeps "go quietly" (B059).
      attendanceVisibility: data.attendanceVisibility,
    };
    // `paymentState` is left alone: waiting has no money of its own, and someone
    // who left a spot they paid for may still have a refund on its way. Taking an
    // offered spot sets it anew.
    return tx.participation.upsert({
      where: { eventId_userId: { eventId: data.eventId, userId: data.userId } },
      update: fields,
      create: {
        eventId: data.eventId,
        userId: data.userId,
        invitedByUserId: data.invitedByUserId,
        ...fields,
      },
    });
  }

  /** Took the offered spot: the commit continues as usual. */
  async accepted(tx: Tx, participationId: string) {
    await this.jobs.cancel(tx, 'pay_offer_expiry', participationId);
  }

  /** Left the waitlist (or turned the offer down). */
  async leave(tx: Tx, participationId: string) {
    const p = await tx.participation.update({
      where: { id: participationId },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        waitlistPosition: null,
        offerExpiresAt: null,
      },
    });
    await this.jobs.cancel(tx, 'pay_offer_expiry', participationId);
    await this.spotOpened(tx, p.eventId);
  }

  /**
   * Offers free spots to the next people in line. Free = capacity minus spots
   * taken minus offers still open, so calling this twice offers nothing twice.
   * Offers that ran out end first, whether or not their expiry jobs have run,
   * and those people are told only once the spots have been offered on: "we
   * offered it to the next person" as many times as someone was offered one,
   * "your offer ran out" otherwise. Every path that ends an offer comes here
   * (the expiry job, a join, a spot opening), with one clock (`now`). Returns
   * how many people were offered a spot.
   *
   * `taking` is someone on the list who is taking a free spot in this same
   * request: they are offered it in their turn like anyone else (so the charge
   * counts as a refill), but not told "a spot is yours" while they take it.
   */
  async spotOpened(
    tx: Tx,
    eventId: string,
    opts: { now?: Date; end?: string[]; taking?: string } = {},
  ): Promise<number> {
    const now = opts.now ?? new Date();
    const [event] = await tx.$queryRaw<
      { status: string; starts_at: Date; committed_count: number; max_spots: number }[]
    >`SELECT status, starts_at, committed_count, max_spots FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
    if (!event || !['open', 'confirmed'].includes(event.status)) return 0;
    const ended = await this.endRunOutOffers(tx, eventId, now, opts.end ?? []);
    const offered = await this.offerFree(tx, eventId, event, now, opts.taking);
    for (const [i, id] of ended.entries()) {
      await this.engine.notice(
        tx,
        id,
        i < offered ? 'waitlist_offer_expired' : 'waitlist_offer_lapsed',
      );
    }
    return offered;
  }

  /** Offers the free spots to the next in line. Returns how many. */
  private async offerFree(
    tx: Tx,
    eventId: string,
    event: { starts_at: Date; committed_count: number; max_spots: number },
    at: Date,
    taking?: string,
  ): Promise<number> {
    const offerExpiresAt = offerEndsAt(event.starts_at, at);
    if (!offerExpiresAt) return 0;

    const free = event.max_spots - event.committed_count - (await this.openOffers(tx, eventId));
    if (free <= 0) return 0;
    const next = await tx.participation.findMany({
      // Someone suspended could neither take the offer nor be told of it.
      where: { eventId, status: 'waitlisted', offerExpiresAt: null, user: { status: 'active' } },
      orderBy: { waitlistPosition: 'asc' },
      take: free,
    });
    for (const p of next) {
      await tx.participation.update({ where: { id: p.id }, data: { offerExpiresAt } });
      await this.jobs.schedule(tx, 'pay_offer_expiry', p.id, offerExpiresAt, {
        eventId,
        payload: { participationId: p.id },
      });
      if (p.id !== taking) await this.engine.notice(tx, p.id, 'waitlist_offer');
    }
    return next.length;
  }

  /**
   * The event will not take anyone else (cancelled, or not happening): everyone
   * waiting leaves the list, offers included, and is told. In the transaction that
   * ends the event, with its row locked, so `spotOpened` offers nothing after it.
   * A list has no upper limit, so this is a few statements whatever its length.
   */
  async close(
    tx: Tx,
    eventId: string,
    notice: 'waitlist_event_cancelled' | 'waitlist_not_happening',
  ) {
    const waiting = await tx.participation.findMany({
      where: { eventId, status: 'waitlisted' },
      select: { id: true, offerExpiresAt: true },
    });
    if (waiting.length === 0) return;
    for (const p of waiting) {
      if (p.offerExpiresAt) await this.jobs.cancel(tx, 'pay_offer_expiry', p.id);
    }
    await tx.participation.updateMany({
      where: { eventId, status: 'waitlisted' },
      data: {
        status: 'cancelled',
        cancelledAt: new Date(),
        waitlistPosition: null,
        offerExpiresAt: null,
      },
    });
    await this.engine.notices(
      tx,
      waiting.map((p) => p.id),
      notice,
    );
  }

  /** Worker: the offer ran out. The person leaves the list and the spot goes to the next. */
  async offerExpired(participationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const p = await tx.participation.findUnique({ where: { id: participationId } });
      if (!p) return;
      const [event] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM events WHERE id = ${p.eventId}::uuid FOR UPDATE`;
      const fresh = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
      if (fresh.status !== 'waitlisted' || !fresh.offerExpiresAt) return;
      const now = new Date();
      if (fresh.offerExpiresAt.getTime() > now.getTime() + 60_000) return;
      if (!['open', 'confirmed'].includes(event?.status ?? '')) {
        // An event that is off or over has told everyone waiting already.
        await tx.participation.update({
          where: { id: fresh.id },
          data: { status: 'cancelled', cancelledAt: now, waitlistPosition: null },
        });
        return;
      }
      // Ended, offered on and told there, like any other offer that ran out.
      await this.spotOpened(tx, fresh.eventId, { now, end: [fresh.id] });
    });
  }
}
