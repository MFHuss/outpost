// Staff console session limits (ADR 0054, SOC-APP-18). The proxy enforces the
// idle timeout on the Next.js server; the API separately refuses destructive
// staff actions without a recent sign-in, so neither depends on this page.
import { cookieNames, isSecureUrl, type SessionCookie } from './session';

/** The console locks after this long without a request to it. */
export const STAFF_IDLE_SECONDS = 15 * 60;

/** Matches the API's cap on any staff call (STAFF_SESSION_MAX_SECONDS there). */
export const STAFF_SESSION_MAX_SECONDS = 12 * 60 * 60;

/** Where a locked console sends people. Not itself locked, or it would loop. */
export const STAFF_SIGN_IN_AGAIN_PATH = '/admin/sign-in-again';

/** The sign-in link that asks Cognito for a new sign-in and comes back to the console. */
export const FRESH_SIGN_IN_HREF = '/auth/sign-in?fresh=1&next=/admin';

export function staffSeenCookieName(appUrl: string): string {
  return `${isSecureUrl(appUrl) ? '__Host-' : ''}op_staff_seen`;
}

/** Pages under /admin, apart from the sign-in-again page. */
export function isStaffConsolePath(pathname: string): boolean {
  if (pathname.replace(/\/$/, '') === STAFF_SIGN_IN_AGAIN_PATH) return false;
  return /^\/admin(\/.*)?$/.test(pathname);
}

/** The token's `auth_time` (when the person signed in), read without verification. */
export function authTimeOf(jwt: string | undefined): number | undefined {
  if (!jwt) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
    const value = payload.auth_time;
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

function within(seconds: number | undefined, limit: number, nowSeconds: number): boolean {
  if (seconds === undefined || !Number.isFinite(seconds)) return false;
  const age = nowSeconds - seconds;
  return age >= -60 && age <= limit;
}

/**
 * The console is open when it was used within the idle limit, or the person
 * signed in within it (the first visit after signing in). Anything missing or
 * malformed counts as idle.
 */
export function staffConsoleOpen(opts: {
  idToken: string | undefined;
  lastSeen: string | undefined;
  now?: number;
}): boolean {
  const nowSeconds = Math.floor((opts.now ?? Date.now()) / 1000);
  const seen =
    opts.lastSeen && /^\d{1,12}$/.test(opts.lastSeen) ? Number(opts.lastSeen) : undefined;
  const authTime = authTimeOf(opts.idToken);
  // The API refuses any staff call after 12 hours, so the console does too.
  if (!within(authTime, STAFF_SESSION_MAX_SECONDS, nowSeconds)) return false;
  return (
    within(seen, STAFF_IDLE_SECONDS, nowSeconds) || within(authTime, STAFF_IDLE_SECONDS, nowSeconds)
  );
}

/** Marks the console as used now. Expires on its own once the idle limit passes. */
export function staffSeenCookie(appUrl: string, now = Date.now()): SessionCookie {
  return {
    name: cookieNames(appUrl).staffSeen,
    value: String(Math.floor(now / 1000)),
    httpOnly: true,
    secure: isSecureUrl(appUrl),
    sameSite: 'lax',
    path: '/',
    maxAge: STAFF_IDLE_SECONDS,
  };
}
