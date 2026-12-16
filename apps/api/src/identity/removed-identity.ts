import { createHash } from 'node:crypto';
import type { Tx } from '../prisma/prisma.service.js';

/**
 * How long a removed sign-in is remembered (B009). It must outlast every token
 * issued before the removal: the 60-minute ID token, and while the identity
 * provider user still exists, ID tokens refreshed from a sign-in that lasts
 * `refresh_token_validity_days` (14, ADR 0025). One day is added for a removal
 * the worker retries. Raise it if the refresh lifetime goes up.
 */
export const REMOVED_IDENTITY_RETENTION_DAYS = 15;

/**
 * An unsalted SHA-256 of the sign-in subject. It cannot be reversed, but it is a
 * pseudonym, not anonymous: anyone who holds the subject (the identity provider,
 * an old token, a backup of the users table) can hash it and link the record to
 * the person. Kept for REMOVED_IDENTITY_RETENTION_DAYS, then deleted.
 */
export function subHash(sub: string): string {
  return createHash('sha256').update(sub).digest('hex');
}

/** In the transaction that deletes or refuses the account. */
export async function recordRemovedIdentity(tx: Tx, sub: string, at: Date): Promise<void> {
  await tx.removedIdentity.upsert({
    where: { subHash: subHash(sub) },
    update: { removedAt: at },
    create: { subHash: subHash(sub), removedAt: at },
  });
}

/**
 * True when the token comes from a sign-in made before the account was removed.
 * `authTime` is the token's `auth_time` (Unix seconds, ADR 0054), which tokens
 * refreshed from that sign-in keep (UNVERIFIED against the Cognito docs). A token
 * with no sign-in time counts as before. A sign-in after the removal (the
 * person came back) may create a new account. Token times are whole seconds, so a
 * sign-in in the same second as the removal counts as after it: a new sign-in
 * straight after deleting must work, and nobody signs in and deletes within one
 * second on another device.
 */
export function signedInBefore(authTime: number | undefined, removedAt: Date): boolean {
  return authTime === undefined || authTime < Math.floor(removedAt.getTime() / 1000);
}
