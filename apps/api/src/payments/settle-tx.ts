import type { PrismaService } from '../prisma/prisma.service.js';

const BASE_MS = 10_000;
/** Settling one person's spot takes about fifteen short statements; this is several times that. */
const PER_SPOT_MS = 250;
const MAX_MS = 5 * 60_000;

/** Transaction limits for settling this many spots at once. */
export function settleTxOptions(spots: number) {
  return { maxWait: BASE_MS, timeout: Math.min(BASE_MS + spots * PER_SPOT_MS, MAX_MS) };
}

/**
 * The limits for a transaction that removes a person (suspension, account
 * deletion). It gives up their own spots and cancels the events they host, with
 * everyone in them. That is one transaction on purpose: either the person is
 * gone and every spot and refund is written, or nothing changed. In parts, a
 * go/no-go in between could charge someone who was already removed. Prisma's
 * 5 seconds would roll it all back for someone with many spots, the same way
 * on every try, so the limit grows with the number of spots instead.
 */
export async function personRemovalTx(prisma: PrismaService, userId: string) {
  const live = { in: ['going' as const, 'requested' as const, 'waitlisted' as const] };
  const [own, hosted] = await Promise.all([
    prisma.participation.count({
      where: { userId, status: live, event: { startsAt: { gt: new Date() } } },
    }),
    prisma.participation.count({
      where: {
        status: live,
        event: { hostUserId: userId, status: { in: ['open', 'confirmed'] } },
      },
    }),
  ]);
  return settleTxOptions(own + hosted);
}
