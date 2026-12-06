import { randomBytes } from 'node:crypto';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // no l, o, 0, 1

/** Short random id for public URLs, never sequential (data-model.md, IDs). */
export function randomId(length = 6): string {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** `thursday-pickup-soccer-k3m9qa`: readable, and unique because of the suffix. */
export function eventSlug(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return base ? `${base}-${randomId()}` : randomId(8);
}

/** Invite-link tokens: 128 bits, URL-safe. */
export function inviteToken(): string {
  return randomBytes(16).toString('base64url');
}
