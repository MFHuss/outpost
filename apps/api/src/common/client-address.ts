import { Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

/**
 * The visitor's address behind the web server (ADR 0058, B091).
 *
 * The web app calls the API from its own server, so the API sees the hosting
 * platform's outgoing addresses, not the visitor's. When VISITOR_ADDRESS_SECRET
 * is set on both sides, the web server adds this header to each call:
 *
 *   x-outpost-visitor: v1;<address>;<unix seconds>;<HMAC-SHA256, base64url>
 *
 * The HMAC covers a purpose label, the environment (APP_ENV here, set as
 * VISITOR_ADDRESS_ENV on the web), the method, the path with its query, the
 * address and the timestamp, so a captured value is only good for the same
 * request to the same environment for a few minutes. Only the HMAC travels,
 * never the secret.
 *
 * Anything wrong with the header (no secret here, bad format, wrong HMAC,
 * stale or future timestamp, not an IP address) means it is ignored and the
 * source address is used, exactly as without it. A request is never refused
 * because of this header. A refused header is logged as a warning with only
 * the reason, at most once a minute per reason (`reportRefusal`).
 */
export const VISITOR_HEADER = 'x-outpost-visitor';
export const VISITOR_HEADER_VERSION = 'v1';
/** How far the web server's clock and ours may disagree, either way. */
export const VISITOR_MAX_SKEW_SECONDS = 300;
export const VISITOR_SECRET_MIN_LENGTH = 32;
const PURPOSE = 'outpost-visitor-v1';

/** Why a header that was present was ignored. Never the header or the address. */
export type VisitorRefusal = 'shape' | 'time' | 'signature';

export interface VisitorClaim {
  /** The API's APP_ENV: a header made for dev is refused by staging. */
  environment: string;
  method: string;
  /** Path and query exactly as sent, e.g. `/v1/events?near=calgary`. */
  path: string;
  address: string;
  /** Unix seconds. */
  timestamp: number;
}

/** The HMAC the web server sends. Kept in step with apps/web/src/lib/visitor.ts (shared test vector). */
export function visitorSignature(secret: string, claim: VisitorClaim): string {
  const message = [
    PURPOSE,
    claim.environment,
    claim.method.toUpperCase(),
    claim.path,
    claim.address,
    String(claim.timestamp),
  ].join('\n');
  return createHmac('sha256', secret).update(message, 'utf8').digest('base64url');
}

/** A bare IPv4 or IPv6 address: no port, no zone, no list. */
export function isPlainAddress(value: string): boolean {
  return value.length <= 45 && !value.includes('%') && isIP(value) !== 0;
}

export interface VisitorKey {
  secret: string | undefined;
  /** The API's APP_ENV. */
  environment: string;
}

export type VisitorCheck =
  | { address: string }
  | { refused: VisitorRefusal }
  /** No header, or no secret here: nothing to check and nothing to report. */
  | { absent: true };

/**
 * Checks `header`. Never throws. `path` is the request target as received
 * (Express `originalUrl`).
 */
export function checkVisitor(
  header: string | string[] | undefined,
  request: { method: string; path: string },
  key: VisitorKey,
  nowMs: number = Date.now(),
): VisitorCheck {
  if (!key.secret || header === undefined) return { absent: true };
  if (typeof header !== 'string' || header.length > 200) return { refused: 'shape' };
  const parts = header.split(';');
  if (parts.length !== 4) return { refused: 'shape' };
  const [version, address, stamp, signature] = parts as [string, string, string, string];
  if (version !== VISITOR_HEADER_VERSION || !isPlainAddress(address)) return { refused: 'shape' };
  if (!/^\d{1,12}$/.test(stamp) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) {
    return { refused: 'shape' };
  }
  const timestamp = Number(stamp);
  if (Math.abs(nowMs / 1000 - timestamp) > VISITOR_MAX_SKEW_SECONDS) return { refused: 'time' };
  const expected = visitorSignature(key.secret, {
    ...request,
    environment: key.environment,
    address,
    timestamp,
  });
  const given = Buffer.from(signature, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return { refused: 'signature' };
  }
  return { address };
}

/** The verified visitor address in `header`, or undefined. */
export function verifiedVisitor(
  header: string | string[] | undefined,
  request: { method: string; path: string },
  key: VisitorKey,
  nowMs: number = Date.now(),
): string | undefined {
  const result = checkVisitor(header, request, key, nowMs);
  return 'address' in result ? result.address : undefined;
}

/** The eight 16-bit groups of an address that `isIP` already called IPv6. */
function ipv6Groups(address: string): number[] {
  let text = address.toLowerCase();
  const tail: number[] = [];
  if (text.includes('.')) {
    // A dotted IPv4 ending (`::ffff:192.0.2.1`) is the last two groups.
    const cut = text.lastIndexOf(':');
    const [a, b, c, d] = text
      .slice(cut + 1)
      .split('.')
      .map(Number) as [number, number, number, number];
    tail.push((a << 8) | b, (c << 8) | d);
    text = text.slice(0, cut + 1);
    if (!text.endsWith('::')) text = text.slice(0, -1);
  }
  const parse = (s: string) => (s ? s.split(':').map((g) => parseInt(g, 16)) : []);
  if (!text.includes('::')) return [...parse(text), ...tail];
  const [head = '', rest = ''] = text.split('::');
  const front = parse(head);
  const back = [...parse(rest), ...tail];
  return [...front, ...Array<number>(8 - front.length - back.length).fill(0), ...back];
}

/** An IPv4 address stays as is; an IPv4-mapped IPv6 address becomes IPv4. */
export function normalizeAddress(address: string): string {
  if (isIP(address) !== 6) return address;
  const g = ipv6Groups(address);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff].join('.');
  }
  return address.toLowerCase();
}

/**
 * What a rate limit counts against: an IPv4 address, or the /64 an IPv6
 * address is in. One home or phone usually gets a whole /64, so counting
 * single IPv6 addresses would let one client spread over millions of buckets.
 */
export function addressKey(address: string | undefined): string {
  if (!address) return 'unknown';
  const normal = normalizeAddress(address);
  if (isIP(normal) !== 6) return normal;
  const prefix = ipv6Groups(normal)
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':');
  return `${prefix}::/64`;
}

export interface ClientRequest {
  /** Express `req.ip`: the source address after the trusted proxy hops. */
  ip?: string;
  method?: string;
  originalUrl?: string;
  url?: string;
  headers?: IncomingHttpHeaders;
}

export interface ClientAddress {
  /** The visitor's address when the web server vouched for it, else the source address. */
  address: string | undefined;
  /** True when the address came from a verified visitor header. */
  viaWebServer: boolean;
}

export interface ClientAddressConfig {
  /** VISITOR_ADDRESS_SECRET. Undefined or blank turns the header off. */
  secret: string | undefined;
  /** APP_ENV. */
  environment: string;
  /** Where refusal warnings go. Default: Nest's logger (pino in the API). */
  warn?: (message: string) => void;
}

/** At most one warning per reason per minute per process, so a stream of bad headers cannot fill the logs. */
export const REFUSAL_WARNING_INTERVAL_MS = 60_000;

const nestWarn = (message: string) => Logger.warn(message, 'ClientAddress');
let key: VisitorKey = { secret: undefined, environment: '' };
let warn: (message: string) => void = nestWarn;
let resolved = new WeakMap<object, ClientAddress>();
let lastWarned = new Map<VisitorRefusal, number>();
let suppressed = new Map<VisitorRefusal, number>();

/** Set once at start-up (AppModule). */
export function configureClientAddress(config: ClientAddressConfig): void {
  key = { secret: config.secret?.trim() || undefined, environment: config.environment };
  warn = config.warn ?? nestWarn;
  resolved = new WeakMap();
  lastWarned = new Map();
  suppressed = new Map();
}

/**
 * Says that a header was present and ignored, with the reason only: never the
 * header, the address or the signature. A wrong secret, a clock problem or a
 * proxy that changes the path then shows in the logs instead of quietly
 * falling back to the source address.
 */
function reportRefusal(reason: VisitorRefusal, nowMs: number): void {
  const last = lastWarned.get(reason);
  if (last !== undefined && nowMs - last < REFUSAL_WARNING_INTERVAL_MS) {
    suppressed.set(reason, (suppressed.get(reason) ?? 0) + 1);
    return;
  }
  const skipped = suppressed.get(reason) ?? 0;
  lastWarned.set(reason, nowMs);
  suppressed.set(reason, 0);
  warn(
    `Ignored the ${VISITOR_HEADER} header (${reason}); limits use the source address.` +
      (skipped > 0 ? ` ${skipped} more ignored for this reason since the last warning.` : ''),
  );
}

/**
 * The one answer to "who is calling" for the throttle key, the refused-token
 * limiter and the `clientIp` log field, worked out once per request so they
 * cannot disagree.
 */
export function clientAddress(req: ClientRequest): ClientAddress {
  const known = resolved.get(req);
  if (known) return known;
  const now = Date.now();
  const check = checkVisitor(
    req.headers?.[VISITOR_HEADER],
    { method: req.method ?? '', path: req.originalUrl ?? req.url ?? '' },
    key,
    now,
  );
  if ('refused' in check) reportRefusal(check.refused, now);
  const result: ClientAddress =
    'address' in check
      ? { address: normalizeAddress(check.address), viaWebServer: true }
      : {
          address: req.ip === undefined ? undefined : normalizeAddress(req.ip),
          viaWebServer: false,
        };
  resolved.set(req, result);
  return result;
}

/** The rate-limit key for the caller's address (`addressKey` of `clientAddress`). */
export function clientAddressKey(req: ClientRequest): string {
  return addressKey(clientAddress(req).address);
}
