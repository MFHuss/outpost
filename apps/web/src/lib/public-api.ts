import 'server-only';
import { createApiClient } from '@outpost/api-client';
import { signVisitor } from './api';
import { env } from './env';

/**
 * An API client that never sends a session, even when the visitor is signed in.
 * The venue's answer page uses it, so an answer is always recorded as the link's
 * (ADR 0049), never as whoever happens to be signed in on that browser. It still
 * signs the visitor's address (ADR 0058), so a refused link is logged and limited
 * against the visitor, not the web server. No cookie, session or token is sent.
 */
export async function publicApi() {
  return signVisitor(
    createApiClient({
      baseUrl: env().API_URL,
      fetch: (input) => fetch(input, { cache: 'no-store' }),
    }),
  );
}

/** The shape of a venue link token (32 random bytes, base64url). Anything else is not valid. */
export const VENUE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
