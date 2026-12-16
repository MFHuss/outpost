import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { emailHash } from '../identity/email-hash.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';

/** 32 random bytes in base64url: always 43 characters from this alphabet. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** sha256 hex of a token. Only this is stored; the token lives only in the email. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export type LinkPurpose = 'answer' | 'withdraw';

/**
 * The venue's signed links (ADR 0049): a random secret checked against the
 * database, not a JWT, so any link can be revoked. Opening one changes nothing;
 * only the answer, withdraw and flag routes act on it.
 */
@Injectable()
export class VendorLinks {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Mints a link for an email to `sentTo` and returns the token, for the email
   * only. Never log or store it. The address is kept as its hash, so a flag from
   * this email acts on the address it reached, whatever the contact is later.
   */
  async mint(
    tx: Tx,
    booking: { id: string; revision: number },
    purpose: LinkPurpose,
    expiresAt: Date,
    sentTo: string,
  ): Promise<string> {
    const { token, hash } = newToken();
    await tx.vendorBookingLink.create({
      data: {
        bookingId: booking.id,
        revision: booking.revision,
        purpose,
        tokenHash: hash,
        contactHash: emailHash(sentTo),
        expiresAt,
      },
    });
    return token;
  }

  /**
   * The link row for a token, used, expired and revoked ones included (the flags
   * work on those). Null for anything malformed or unknown. Reads without a lock.
   */
  async find(token: unknown) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
    return this.prisma.vendorBookingLink.findUnique({ where: { tokenHash: hashToken(token) } });
  }

  /** Revokes every live link of a booking (an answer, a re-ask or an ending). */
  async revokeAll(tx: Tx, bookingId: string, now = new Date()) {
    await tx.vendorBookingLink.updateMany({
      where: { bookingId, revokedAt: null },
      data: { revokedAt: now },
    });
  }

  async everMinted(client: Tx | PrismaService, bookingId: string): Promise<boolean> {
    return (await client.vendorBookingLink.count({ where: { bookingId } })) > 0;
  }
}
