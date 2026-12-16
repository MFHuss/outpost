import type { Tx } from '../prisma/prisma.service.js';

/**
 * One person's take-down requests (ADR 0050) run one at a time, and their account
 * deletion waits for one in flight. Taken first in the transaction, before any
 * row lock (the photo's, the user's, an event's), on both paths.
 */
export async function lockTakedowns(tx: Tx, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`recap-takedown:${userId}`}, 0))`;
}
