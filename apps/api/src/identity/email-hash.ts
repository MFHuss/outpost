import { createHash } from 'node:crypto';

/**
 * A stable, one-way stand-in for an email address, for records that must
 * outlive an account (block tombstones, WRK-15). Emails are compared
 * case-insensitively, as the users table does (citext).
 */
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
