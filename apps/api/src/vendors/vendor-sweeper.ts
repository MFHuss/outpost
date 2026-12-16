import { Injectable } from '@nestjs/common';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SEND_CUTOFF_MS } from './booking-rules.js';
import { VendorsWorker } from './vendors-worker.js';

const STUCK_MS = 30 * 60_000;

/**
 * Hourly (housekeeping.ts): sends again a request whose message was lost, and
 * ends any request past its deadline whose expiry job didn't run. No retention
 * deletes here: those periods are the owner's decision (open-questions.md).
 */
@Injectable()
export class VendorSweeper {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly worker: VendorsWorker,
  ) {}

  async run(now = new Date()) {
    const stuck = await this.prisma.vendorBooking.findMany({
      where: {
        status: 'requested',
        sentAt: null,
        askAt: { lte: now },
        updatedAt: { lt: new Date(now.getTime() - STUCK_MS) },
        respondBy: { gt: new Date(now.getTime() + SEND_CUTOFF_MS) },
      },
      select: { id: true, revision: true },
      take: 200,
    });
    for (const b of stuck) {
      await this.prisma.$transaction(async (tx) => {
        await tx.vendorBooking.update({ where: { id: b.id }, data: { updatedAt: now } });
        await this.outbox.add(
          tx,
          'vendors.send_request',
          { type: 'vendor_booking', id: b.id },
          { bookingId: b.id, revision: b.revision },
        );
      });
    }
    const late = await this.prisma.vendorBooking.findMany({
      where: { status: 'requested', respondBy: { lte: now } },
      select: { id: true },
      take: 200,
    });
    for (const b of late) await this.worker.expire(b.id, now);
    return { resent: stuck.length, expired: late.length };
  }
}
