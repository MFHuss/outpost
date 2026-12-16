import 'server-only';
import { createApiClient } from '@outpost/api-client';
import { env } from './env';

/**
 * An API client that never sends a session, even when the visitor is signed in.
 * The venue's answer page uses it, so an answer is always recorded as the link's
 * (ADR 0049), never as whoever happens to be signed in on that browser.
 */
export function publicApi() {
  return createApiClient({
    baseUrl: env().API_URL,
    fetch: (input) => fetch(input, { cache: 'no-store' }),
  });
}

/** The shape of a venue link token (32 random bytes, base64url). Anything else is not valid. */
export const VENUE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
