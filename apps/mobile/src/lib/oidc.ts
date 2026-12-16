// Sign-in checks that match the web's (mobile review MOB-6, ticket SOC-APP-23). Pure,
// so they run under Vitest; auth.ts does the I/O.
//
// The web verifies the ID token from its callback with aws-jwt-verify: signature,
// expiry, issuer, audience, token use, and the nonce it sent (apps/web/src/lib/id-token.ts).
// The app has no user pool ID and does not fetch the pool's keys, so it checks what can
// be read from the token itself: the nonce, the audience and the token use. The
// signature, the issuer and the expiry are checked by the API on every request, as they
// are for the web's tokens (expiry against the server's clock, not the phone's).
import { jwtPayload } from './jwt';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url without padding, as the web's `randomBytes(16).toString('base64url')`. */
export function base64UrlFromBytes(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += ALPHABET[(buffer >> bits) & 0x3f];
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (6 - bits)) & 0x3f];
  return out;
}

/** Bytes of randomness for `state` and `nonce`, the same as the web's. */
export const RANDOM_BYTES = 16;

export type IdTokenProblem = 'unreadable' | 'nonce_mismatch' | 'wrong_audience' | 'wrong_token_use';

/**
 * Why the ID token from the token endpoint must not become a session, or null.
 *
 * No expiry check here, on purpose: the token has just come from Cognito over TLS, and a
 * phone whose clock runs fast would otherwise be refused at every sign-in with no way to
 * fix it from the app. The API checks `exp` against its own clock on every request.
 */
export function idTokenProblem(
  token: string,
  expected: { nonce: string; clientId: string },
): IdTokenProblem | null {
  const payload = jwtPayload(token);
  if (!payload) return 'unreadable';
  // As the web: an empty expected nonce never matches.
  if (!expected.nonce || payload.nonce !== expected.nonce) return 'nonce_mismatch';
  if (!expected.clientId || payload.aud !== expected.clientId) return 'wrong_audience';
  if (payload.token_use !== 'id') return 'wrong_token_use';
  return null;
}

export interface Revocation {
  token: string;
  clientId: string;
  domain: string;
}

/**
 * What to revoke at Cognito when a session ends, or null when there is nothing to
 * revoke (local mode, no refresh token, or Cognito not configured). Used by sign-out
 * and by the under-18 path, as the web does in both (WEB-3). Callers capture it before
 * anything can clear the session.
 */
export function revocationFor(
  session: { refreshToken: string | null } | null,
  cognito: { domain: string; clientId: string },
): Revocation | null {
  if (!session?.refreshToken || !cognito.domain || !cognito.clientId) return null;
  return { token: session.refreshToken, clientId: cognito.clientId, domain: cognito.domain };
}
