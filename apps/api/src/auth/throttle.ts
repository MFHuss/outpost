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
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import type { AuthedRequest } from './decorators.js';

/**
 * Who a request counts against (security review T01, API-1): the signed-in
 * user when there is one, otherwise the client IP. Keying on the user means
 * people behind one address (a campus, a carrier NAT, the web server) don't
 * share a bucket, and one account can't spread its load over many addresses.
 *
 * The IP is Express's `req.ip`, which honours `trust proxy` (set from
 * TRUST_PROXY_HOPS in AppModule), so behind the ALB it is the caller's address
 * and not the load balancer's.
 */
export function throttleTracker(req: Pick<AuthedRequest, 'user' | 'ip'>): string {
  return req.user ? `user:${req.user.id}` : `ip:${req.ip ?? 'unknown'}`;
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
export function linkTracker(req: Pick<AuthedRequest, 'user' | 'ip'> & { body?: unknown }): string {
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
