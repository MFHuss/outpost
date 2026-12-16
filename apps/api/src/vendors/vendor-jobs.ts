import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import type { Tx } from '../prisma/prisma.service.js';

/**
 * Timed venue-request work, the same shape as PaymentJobs. The job runner hands
 * every `vendor_` job to the vendors queue (vendors.job_due). Schedule names are
 * `<kind>-<bookingId>`: at most 58 characters, under EventBridge's 64 (UNVERIFIED).
 */
export type VendorJobKind =
  | 'vendor_send_request'
  | 'vendor_request_nudge'
  | 'vendor_request_expire'
  | 'vendor_count'
  | 'vendor_rename';

export const VENDOR_JOB_KINDS: readonly VendorJobKind[] = [
  'vendor_send_request',
  'vendor_request_nudge',
  'vendor_request_expire',
  'vendor_count',
  'vendor_rename',
];

/**
 * A rename waits this long before the venue hears of it, so a run of edits makes
 * one email with the latest name (and nothing when it ends where it started).
 */
export const RENAME_DELAY_MS = 15 * 60_000;
/** Rename emails per booking, and per vendor and series, in any 24 hours. */
export const RENAMES_PER_DAY = 3;

/** The same, per host and venue over all their events, so many one-off events can't get around the cap. */
export const RENAMES_PER_DAY_HOST_VENUE = 5;
export const RENAME_WINDOW_MS = 24 * 3600_000;

/**
 * When a cap of `cap` emails per window has room again, given the send times in
 * the window (one entry per email). Null if there is room now.
 */
export function windowFreesAt(sentAt: number[], cap: number): number | null {
  const sorted = [...new Set(sentAt)].sort((a, b) => a - b);
  if (sorted.length < cap) return null;
  return sorted[sorted.length - cap]! + RENAME_WINDOW_MS;
}

export interface VendorJobPayload {
  bookingId: string;
  revision: number;
}

export function isVendorJob(kind: string): kind is VendorJobKind {
  return kind.startsWith('vendor_');
}

@Injectable()
export class VendorJobs {
  constructor(private readonly outbox: OutboxService) {}

  async schedule(
    tx: Tx,
    kind: VendorJobKind,
    booking: { id: string; eventId: string; revision: number },
    runAt: Date,
  ) {
    const scheduleName = `${kind}-${booking.id}`;
    const payload = {
      bookingId: booking.id,
      revision: booking.revision,
    } satisfies VendorJobPayload as unknown as Prisma.InputJsonValue;
    const job = await tx.scheduledJob.upsert({
      where: { scheduleName },
      update: { runAt, status: 'scheduled', attempts: 0, lastError: null, payload },
      create: { scheduleName, kind, runAt, eventId: booking.eventId, payload },
    });
    await this.outbox.add(
      tx,
      'platform.schedule_sync',
      { type: 'scheduled_job', id: job.id },
      { jobId: job.id },
    );
  }

  async cancel(tx: Tx, kind: VendorJobKind, bookingId: string) {
    const job = await tx.scheduledJob.findUnique({
      where: { scheduleName: `${kind}-${bookingId}` },
    });
    if (!job || job.status !== 'scheduled') return;
    await tx.scheduledJob.update({ where: { id: job.id }, data: { status: 'cancelled' } });
    await this.outbox.add(
      tx,
      'platform.schedule_sync',
      { type: 'scheduled_job', id: job.id },
      { jobId: job.id },
    );
  }

  /** Endings, answers and re-asks cancel every job of the booking. */
  async cancelAll(tx: Tx, bookingId: string) {
    for (const kind of VENDOR_JOB_KINDS) await this.cancel(tx, kind, bookingId);
  }
}
