import { Injectable } from '@nestjs/common';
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
    engine.onSpotOpened((tx, eventId) => this.spotOpened(tx, eventId));
  }

  /** Offers still open, which hold a spot each. */
  openOffers(tx: Tx, eventId: string, exceptParticipationId?: string) {
    return tx.participation.count({
      where: {
        eventId,
        status: 'waitlisted',
        offerExpiresAt: { gt: new Date() },
        ...(exceptParticipationId && { id: { not: exceptParticipationId } }),
      },
    });
  }

  /** True when this participation holds an offer that hasn't run out. */
  hasOffer(p: Pick<Participation, 'status' | 'offerExpiresAt'> | null) {
    return !!p && p.status === 'waitlisted' && !!p.offerExpiresAt && p.offerExpiresAt > new Date();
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
      paymentState: null,
      cancelledAt: null,
    };
    return tx.participation.upsert({
      where: { eventId_userId: { eventId: data.eventId, userId: data.userId } },
      update: fields,
      create: {
        eventId: data.eventId,
        userId: data.userId,
        attendanceVisibility: data.attendanceVisibility,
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
   */
  async spotOpened(tx: Tx, eventId: string) {
    const [event] = await tx.$queryRaw<
      { status: string; starts_at: Date; committed_count: number; max_spots: number }[]
    >`SELECT status, starts_at, committed_count, max_spots FROM events WHERE id = ${eventId}::uuid FOR UPDATE`;
    if (!event || !['open', 'confirmed'].includes(event.status)) return;
    const now = Date.now();
    const expires = Math.min(now + OFFER_MS, event.starts_at.getTime() - OFFER_CUTOFF_MS);
    if (expires - now < MIN_OFFER_MS) return;

    const free = event.max_spots - event.committed_count - (await this.openOffers(tx, eventId));
    if (free <= 0) return;
    const next = await tx.participation.findMany({
      where: { eventId, status: 'waitlisted', offerExpiresAt: null },
      orderBy: { waitlistPosition: 'asc' },
      take: free,
    });
    for (const p of next) {
      const offerExpiresAt = new Date(expires);
      await tx.participation.update({ where: { id: p.id }, data: { offerExpiresAt } });
      await this.jobs.schedule(tx, 'pay_offer_expiry', p.id, offerExpiresAt, {
        eventId,
        payload: { participationId: p.id },
      });
      await this.engine.notice(tx, p.id, 'waitlist_offer');
    }
  }

  /** Worker: the offer ran out. The person leaves the list and the spot goes to the next. */
  async offerExpired(participationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const p = await tx.participation.findUnique({ where: { id: participationId } });
      if (!p) return;
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${p.eventId}::uuid FOR UPDATE`;
      const fresh = await tx.participation.findUniqueOrThrow({ where: { id: participationId } });
      if (fresh.status !== 'waitlisted' || !fresh.offerExpiresAt) return;
      if (fresh.offerExpiresAt.getTime() > Date.now() + 60_000) return;
      await tx.participation.update({
        where: { id: fresh.id },
        data: { status: 'cancelled', cancelledAt: new Date(), waitlistPosition: null },
      });
      await this.engine.notice(tx, fresh.id, 'waitlist_offer_expired');
      await this.spotOpened(tx, fresh.eventId);
    });
  }
}
