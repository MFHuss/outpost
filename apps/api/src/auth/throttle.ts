import { Inject, Injectable, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  getOptionsToken,
  getStorageToken,
  Throttle,
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  type ThrottlerModuleOptions,
  type ThrottlerStorage,
} from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import { clientAddressKey, type ClientRequest } from '../common/client-address.js';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import type { AuthedRequest } from './decorators.js';

/**
 * Who a request counts against (security review T01, API-1): the signed-in
 * user when there is one, otherwise the client IP. Keying on the user means
 * people behind one address (a campus, a carrier NAT, the web server) don't
 * share a bucket, and one account can't spread its load over many addresses.
 *
 * The address comes from `clientAddress` (ADR 0058): the visitor's address
 * when the web server vouched for it with a valid signed header, otherwise
 * Express's `req.ip`, which honours `trust proxy` (set from TRUST_PROXY_HOPS
 * in AppModule), so behind the ALB it is the caller's address and not the load
 * balancer's. IPv6 addresses count per /64.
 */
export function throttleTracker(req: Pick<AuthedRequest, 'user'> & ClientRequest): string {
  return req.user ? `user:${req.user.id}` : `ip:${clientAddressKey(req)}`;
}

/**
 * Registered as a global guard right after AuthGuard (auth.module.ts), so
 * `req.user` is already set when the tracker runs.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  constructor(
    @Inject(getOptionsToken()) options: ThrottlerModuleOptions,
    @Inject(getStorageToken()) storageService: ThrottlerStorage,
    reflector: Reflector,
    private readonly securityEvents: SecurityEvents,
  ) {
    super(options, storageService, reflector);
  }

  /** Counts refusals as `throttle.limited` (SOC-APP-08), then answers 429 as usual. */
  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    this.securityEvents.emit(SECURITY_EVENTS.throttled, {
      userId: req.user?.id,
      route: `${req.method} ${req.route?.path ?? 'unknown'}`,
    });
    return super.throwThrottlingException(context, detail);
  }

  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return throttleTracker(req as unknown as AuthedRequest);
  }
}

/**
 * Per-user limits on routes that cost money or reach other people (T11,
 * API-7). Each route has its own bucket per user (or per IP when signed out).
 * On these routes the limit replaces the default 120 a minute, which is also
 * per route. The store is in memory, so with several API tasks the limit is
 * per task.
 */
export const LimitPerMinute = (limit: number) => Throttle({ default: { limit, ttl: 60_000 } });
export const LimitPerHour = (limit: number) => Throttle({ default: { limit, ttl: 3_600_000 } });

/**
 * Venue link routes (ADR 0049): every venue page reaches the API from the web
 * server's address, so an IP bucket would lump all venues together. These count
 * per link instead (a hash of the token, never the token), else per caller.
 */
export function linkTracker(
  req: Pick<AuthedRequest, 'user'> & ClientRequest & { body?: unknown },
): string {
  const token = (req.body as { token?: unknown } | undefined)?.token;
  if (typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    return `link:${createHash('sha256').update(token, 'utf8').digest('hex')}`;
  }
  return throttleTracker(req);
}

export const LimitPerToken = (limit: number) =>
  Throttle({
    default: {
      limit,
      ttl: 60_000,
      getTracker: (req: Record<string, unknown>) => linkTracker(req as never),
    },
  });

/**
 * Refused tokens per client address per minute before AuthGuard answers 429
 * instead of 401 (SOC-APP-25). A refusal happens in AuthGuard, before
 * UserThrottlerGuard runs, so without this nothing limits how many bad tokens
 * one address can send (each costs a signature check and a log line).
 */
export const REFUSED_TOKEN_LIMIT = { limit: 30, ttlMs: 60_000 } as const;

/**
 * Counts refused tokens per client address in the throttler's own storage.
 * Only refusals are counted, and only after the token has been checked, so a
 * valid token from an address that is over the limit still signs in: people
 * behind one address (an office, a campus, a carrier NAT, the web server)
 * are never locked out by someone else's bad tokens, they only get 429 for
 * their own bad token until the minute passes. The address is the same one the
 * throttle uses (`clientAddressKey`, see throttleTracker). In memory, so per
 * API task.
 */
@Injectable()
export class RefusedTokenLimiter {
  constructor(@Inject(getStorageToken()) private readonly storage: ThrottlerStorage) {}

  /**
   * Records one refusal from this address. Returns null while under the
   * limit, otherwise the seconds until the address may try again.
   */
  async refused(req: ClientRequest): Promise<number | null> {
    const { limit, ttlMs } = REFUSED_TOKEN_LIMIT;
    const record = await this.storage.increment(
      `refused-token:ip:${clientAddressKey(req)}`,
      ttlMs,
      limit,
      ttlMs,
      'refused-token',
    );
    return record.isBlocked ? Math.max(1, record.timeToBlockExpire) : null;
  }
}
