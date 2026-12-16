import { ConflictException } from '@nestjs/common';
import type { ReportReason, ReportTarget } from '../generated/prisma/client.js';
import type { OutboxService } from '../outbox/outbox.service.js';
import type { Tx } from '../prisma/prisma.service.js';

/**
 * Filing a report, shared by `POST /v1/reports` and a recap take-down request
 * (ADR 0050). A plain function over the caller's transaction, so the recaps
 * module uses it without importing the moderation module (which imports recaps
 * for its viewer checks).
 */

/** Hate, safety and photo consent first (data-model.md, moderation). */
export function priorityFor(reason: ReportReason): number {
  if (reason === 'hate' || reason === 'safety' || reason === 'photo_consent') return 0;
  if (reason === 'harassment' || reason === 'fraud') return 1;
  return 2;
}

/**
 * Below every report reason (0 to 2): the staff report that covers a person's
 * instant recap take-downs on one event (ADR 0050). Opened by Outpost, not
 * written by the person.
 */
export const TAKEDOWN_COVER_PRIORITY = 3;

/** Daily cap per reporter, so the queue can't be flooded by one account. */
export const REPORTS_PER_DAY = 20;

/**
 * One reporter's reports are filed one at a time, so reports sent at the same
 * moment can't all pass the open-report check and the daily cap before any is
 * saved (D032). Taken first in the transaction, before the photo's row lock that
 * a holding report takes. Keep the key: `ModerationService.report` relies on it.
 */
export async function lockReporter(tx: Tx, reporterId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`reports:${reporterId}`}, 0))`;
}

/** Reasons that hide a recap photo at once, until a moderator looks. */
const HOLDING_REASONS: readonly ReportReason[] = ['photo_consent', 'safety'];

export async function fileReport(
  tx: Tx,
  outbox: OutboxService,
  input: {
    reporterId: string;
    targetType: ReportTarget;
    targetId: string;
    reason: ReportReason;
    details?: string | null;
  },
  /** `cap: false` for a person in a photo asking for it to come down. */
  opts: { cap: boolean },
): Promise<{ id: string }> {
  // A photo_consent or safety report hides a recap photo in the same transaction,
  // unless a moderator already kept it. Also when the person has an open report.
  if (input.targetType === 'recap' && HOLDING_REASONS.includes(input.reason)) {
    await tx.recap.updateMany({
      where: { id: input.targetId, reviewedAt: null, removedAt: null, heldAt: null },
      data: { heldAt: new Date() },
    });
  }
  // One open report per person and target (T11, API-7): repeating it would only
  // inflate the count moderators see.
  const open = await tx.report.findFirst({
    where: {
      reporterId: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      status: { in: ['open', 'in_review'] },
    },
  });
  if (open) return { id: open.id };
  if (opts.cap) {
    const today = await tx.report.count({
      where: {
        reporterId: input.reporterId,
        createdAt: { gte: new Date(Date.now() - 86_400_000) },
      },
    });
    if (today >= REPORTS_PER_DAY) throw new ConflictException({ code: 'report_cap_reached' });
  }
  const r = await tx.report.create({
    data: {
      reporterId: input.reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      details: input.details ?? null,
      priority: priorityFor(input.reason),
    },
  });
  await outbox.add(
    tx,
    'notifications.report_filed',
    { type: 'report', id: r.id },
    { reportId: r.id },
  );
  return { id: r.id };
}
