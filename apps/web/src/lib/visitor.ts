import 'server-only';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Tells the API which visitor a server-side call is for (ADR 0058, B091).
 *
 * Every call to the API leaves from this server, so without this the API's
 * signed-out limits count all visitors behind one hosting address together.
 * With VISITOR_ADDRESS_SECRET set here and on the API, each call carries
 *
 *   x-outpost-visitor: v1;<address>;<unix seconds>;<HMAC-SHA256, base64url>
 *
 * The API checks it (apps/api/src/common/client-address.ts) and ignores it if
 * anything is wrong. The secret itself never leaves this server.
 */
export const VISITOR_HEADER = 'x-outpost-visitor';
const PURPOSE = 'outpost-visitor-v1';

export interface VisitorClaim {
  method: string;
  /** Path and query exactly as sent. */
  path: string;
  address: string;
  /** Unix seconds. */
  timestamp: number;
}

/** Kept in step with the API's `visitorSignature` (shared test vector). */
export function visitorSignature(secret: string, claim: VisitorClaim): string {
  const message = [
    PURPOSE,
    claim.method.toUpperCase(),
    claim.path,
    claim.address,
    String(claim.timestamp),
  ].join('\n');
  return createHmac('sha256', secret).update(message, 'utf8').digest('base64url');
}

/**
 * The visitor's address as the hosting platform reports it, or undefined.
 *
 * Only Vercel's `x-real-ip` is used, and only when running on Vercel
 * (`VERCEL=1`). Vercel sets that header to the connecting client's address and
 * overwrites a value the visitor sent (UNVERIFIED: from memory of Vercel's
 * request header docs, not checked on 2026-12-16; check on a preview before
 * setting the secret in prod, see ADR 0058). `X-Forwarded-For` is never read:
 * a visitor can write it. Anywhere else (a laptop, `next start`, the browser
 * tests) nothing trustworthy says who the visitor is, so nothing is sent.
 */
export function platformVisitorAddress(
  headers: Pick<Headers, 'get'>,
  platform: string | undefined = process.env.VERCEL,
): string | undefined {
  if (platform !== '1') return undefined;
  const value = headers.get('x-real-ip')?.trim();
  if (!value || value.length > 45 || value.includes('%') || isIP(value) === 0) return undefined;
  return value;
}

/** The header value for one call, or undefined when there is nothing to send. */
export function visitorHeaderValue(
  secret: string | undefined,
  address: string | undefined,
  request: { method: string; url: string },
  nowMs: number = Date.now(),
): string | undefined {
  if (!secret || !address) return undefined;
  const url = new URL(request.url);
  const timestamp = Math.floor(nowMs / 1000);
  const path = `${url.pathname}${url.search}`;
  const sig = visitorSignature(secret, { method: request.method, path, address, timestamp });
  return `v1;${address};${timestamp};${sig}`;
}
