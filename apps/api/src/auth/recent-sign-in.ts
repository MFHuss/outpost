import { SetMetadata } from '@nestjs/common';

/**
 * How recent a staff member's sign-in must be (ADR 0054). The age is read from
 * the token's `auth_time`, the time of the sign-in itself, which a token refresh
 * does not move forward (UNVERIFIED against a live Cognito pool).
 */

/** Any staff route: a sign-in older than this is refused, however active the session. */
export const STAFF_SESSION_MAX_SECONDS = 12 * 60 * 60;

/** Destructive staff actions (suspend, remove content, cancel an event). */
export const RECENT_SIGN_IN_SECONDS = 10 * 60;

/** Clock skew allowed for an `auth_time` slightly in the future. */
const SKEW_SECONDS = 60;

export const RECENT_SIGN_IN = 'outpost:recentSignIn';

/**
 * Decides from the request body whether this call is destructive. Without one,
 * every call to the route is.
 */
export type DestructiveWhen = (body: unknown) => boolean;

/** The route needs a sign-in from the last RECENT_SIGN_IN_SECONDS. Checked in RolesGuard. */
export const RecentSignIn = (when: DestructiveWhen = () => true) =>
  SetMetadata(RECENT_SIGN_IN, when);

/**
 * True when the sign-in happened within `maxSeconds` of `now`. Fails closed: a
 * missing or malformed `auth_time`, or one from the future, counts as too old.
 */
export function signedInWithin(
  authTime: number | undefined,
  maxSeconds: number,
  now = Date.now(),
): boolean {
  if (typeof authTime !== 'number' || !Number.isFinite(authTime)) return false;
  const age = Math.floor(now / 1000) - authTime;
  return age >= -SKEW_SECONDS && age <= maxSeconds;
}
