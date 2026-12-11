import { Injectable } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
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
