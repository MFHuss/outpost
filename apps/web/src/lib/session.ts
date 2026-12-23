// Web session handling (ADR 0016, ADR 0027): tokens live only in httpOnly cookies
// set by the Next.js server. Browser JavaScript never sees them; server components
// and server actions attach the token when they call the API.

/** True when the app is served over https, which is every deployed environment. */
export function isSecureUrl(appUrl: string): boolean {
  return appUrl.startsWith('https://');
}

/**
 * Cookie names. On https they carry the `__Host-` prefix, so the browser only
 * accepts them with Secure, Path=/ and no Domain: another subdomain can't plant
 * or overwrite them. Plain http (a developer's machine) can't use the prefix.
 */
export function cookieNames(appUrl: string) {
  const prefix = isSecureUrl(appUrl) ? '__Host-' : '';
  return {
    idToken: `${prefix}op_id`,
    /** Only set when the API is sent access tokens (API_TOKEN_USE=access). */
    accessToken: `${prefix}op_at`,
    refreshToken: `${prefix}op_rt`,
    /** Where to go after sign-in and onboarding, e.g. the event page someone was on. */
    nextPath: `${prefix}op_next`,
    /** Last use of the staff console, for its idle timeout (ADR 0054). */
    staffSeen: `${prefix}op_staff_seen`,
    /**
     * The last sign-in was refused as "email used with another method" (E013): the welcome
     * page says so, and the next sign-in asks Cognito for a new login. Cleared by a finished
     * sign-in, so a cancelled one keeps it, like mobile's logoutOwed.
     */
    conflict: `${prefix}op_conflict`,
    /** The policy versions answered with "Not now" (ADR 0052); see policyLaterCookie. */
    policyLater: `${prefix}op_policy_later`,
  };
}

/** How long the sign-in method conflict is remembered: one more sign-in attempt. */
const CONFLICT_SECONDS = 10 * 60;

export function conflictCookie(appUrl: string): SessionCookie {
  return sessionCookie(cookieNames(appUrl).conflict, '1', CONFLICT_SECONDS, appUrl);
}

/**
 * "Not now" to a policy lasts until the next sign-in: signing out and signing in both clear it,
 * so it never carries over to someone else on this browser either.
 */
export function policyLaterCookie(versions: string, appUrl: string): SessionCookie {
  return sessionCookie(cookieNames(appUrl).policyLater, versions, REFRESH_TOKEN_MAX_AGE, appUrl);
}

/** The sign-in state cookie is only ever sent here. */
export const OAUTH_COOKIE_PATH = '/auth/callback';

/**
 * One cookie per sign-in attempt, so two tabs don't overwrite each other. It is
 * limited to the callback path, which rules out `__Host-`; `__Secure-` still
 * requires https. Returns null for a `state` that isn't one of ours.
 */
export function oauthCookieName(state: string, appUrl: string): string | null {
  if (!/^[\w-]{16,64}$/.test(state)) return null;
  return `${isSecureUrl(appUrl) ? '__Secure-' : ''}op_oauth_${state}`;
}

/** Only same-site paths, so the value can't send people to another site. */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return null;
  // Browsers drop tabs and newlines from URLs and read "\" as "/", so either
  // could turn a path into another host.
  if (value.includes('\\') || [...value].some((c) => c.charCodeAt(0) < 32)) return null;
  return value.slice(0, 500);
}

/**
 * The way back to an event page, invite token included: without it an invite-only event is a
 * 404 for someone who is not on it yet. It only ever travels in the httpOnly op_next cookie or a
 * form body, never in a URL we build, so it stays out of request logs and Referer headers.
 */
export function eventReturnPath(slug: string, invite?: string | null): string {
  return `/e/${encodeURIComponent(slug)}${invite ? `?invite=${encodeURIComponent(invite)}` : ''}`;
}

export interface SessionCookie {
  name: string;
  value: string;
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: string;
  maxAge: number;
}

const REFRESH_TOKEN_MAX_AGE = 30 * 24 * 60 * 60;

function sessionCookie(
  name: string,
  value: string,
  maxAge: number,
  appUrl: string,
  path = '/',
): SessionCookie {
  return {
    name,
    value,
    httpOnly: true,
    secure: isSecureUrl(appUrl),
    sameSite: 'lax',
    path,
    maxAge,
  };
}

/**
 * Removes a cookie. Use this, never `cookies.delete(name)`: that sends no Secure
 * attribute, and browsers ignore such a Set-Cookie for a `__Host-` name, which
 * would leave the person signed in.
 */
export function expiredCookie(name: string, appUrl: string, path = '/'): SessionCookie {
  return sessionCookie(name, '', 0, appUrl, path);
}

/** The cookies that make up a session, all expired. */
export function expiredSessionCookies(appUrl: string): SessionCookie[] {
  const names = cookieNames(appUrl);
  return [names.idToken, names.accessToken, names.refreshToken, names.staffSeen].map((name) =>
    expiredCookie(name, appUrl),
  );
}

/**
 * Signing out on purpose: the session plus the post-sign-up destination and "Not now" to a
 * policy, so the next person on this browser doesn't land on the page the last one came from.
 */
export function signedOutCookies(appUrl: string): SessionCookie[] {
  const names = cookieNames(appUrl);
  return [
    ...expiredSessionCookies(appUrl),
    expiredCookie(names.nextPath, appUrl),
    expiredCookie(names.policyLater, appUrl),
  ];
}

/** Seconds until the token's `exp`, read without verification (the API verifies). */
export function secondsUntilExpiry(jwt: string, now = Date.now()): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp - Math.floor(now / 1000) : 0;
  } catch {
    return 0;
  }
}

function tokenCookie(name: string, token: string, appUrl: string): SessionCookie {
  return sessionCookie(name, token, Math.max(secondsUntilExpiry(token), 0), appUrl);
}

export function idTokenCookie(token: string, appUrl: string): SessionCookie {
  return tokenCookie(cookieNames(appUrl).idToken, token, appUrl);
}

export function refreshTokenCookie(token: string, appUrl: string): SessionCookie {
  return sessionCookie(cookieNames(appUrl).refreshToken, token, REFRESH_TOKEN_MAX_AGE, appUrl);
}

/** The cookies for a fresh token response. */
export function tokenCookies(
  tokens: { id_token: string; access_token?: string; refresh_token?: string },
  appUrl: string,
  apiTokenUse: string | undefined,
): SessionCookie[] {
  const cookies = [idTokenCookie(tokens.id_token, appUrl)];
  if (apiTokenUse === 'access' && tokens.access_token) {
    cookies.push(tokenCookie(cookieNames(appUrl).accessToken, tokens.access_token, appUrl));
  }
  if (tokens.refresh_token) cookies.push(refreshTokenCookie(tokens.refresh_token, appUrl));
  return cookies;
}

/**
 * The bearer token for API calls. The API takes the ID token today (ADR 0016);
 * API_TOKEN_USE=access switches to the access token if the API moves to those.
 */
export function bearerToken(
  jar: { get(name: string): { value: string } | undefined },
  appUrl: string,
  apiTokenUse: string | undefined,
): string | undefined {
  const names = cookieNames(appUrl);
  return jar.get(apiTokenUse === 'access' ? names.accessToken : names.idToken)?.value;
}

/** One sign-in attempt: past this the state cookie is gone and the callback fails anyway. */
const SIGN_IN_SECONDS = 10 * 60;

/**
 * The page to come back to after signing in (OQ-31). While nobody is signed in it lasts as long
 * as one sign-in attempt, so on a shared computer the next person can't inherit it from someone
 * who gave up. Once signed in (`'signed-in'`), it lasts an hour, for onboarding.
 */
export function nextPathCookie(
  path: string,
  appUrl: string,
  phase: 'signing-in' | 'signed-in' = 'signing-in',
): SessionCookie {
  const maxAge = phase === 'signed-in' ? 60 * 60 : SIGN_IN_SECONDS;
  return sessionCookie(cookieNames(appUrl).nextPath, path, maxAge, appUrl);
}

export function oauthStateCookie(name: string, value: string, appUrl: string): SessionCookie {
  return sessionCookie(name, value, SIGN_IN_SECONDS, appUrl, OAUTH_COOKIE_PATH);
}
