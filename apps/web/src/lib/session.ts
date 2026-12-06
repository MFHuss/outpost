// Web session handling (ADR 0016): tokens live only in httpOnly cookies set by
// the Next.js server. Browser JavaScript never sees them; server components and
// server actions attach the ID token when they call the API.

export const ID_TOKEN_COOKIE = 'op_id';
export const REFRESH_TOKEN_COOKIE = 'op_rt';
export const OAUTH_STATE_COOKIE = 'op_oauth';
/** Where to go after sign-in and onboarding, e.g. the event page someone was on. */
export const NEXT_PATH_COOKIE = 'op_next';

/** Only same-site paths, so the cookie can't send people to another site. */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return null;
  }
  return value.slice(0, 500);
}

export function nextPathCookie(path: string, appUrl: string): SessionCookie {
  return {
    name: NEXT_PATH_COOKIE,
    value: path,
    httpOnly: true,
    secure: appUrl.startsWith('https://'),
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60,
  };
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

function secure(appUrl: string): boolean {
  return appUrl.startsWith('https://');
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

export function idTokenCookie(token: string, appUrl: string): SessionCookie {
  return {
    name: ID_TOKEN_COOKIE,
    value: token,
    httpOnly: true,
    secure: secure(appUrl),
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(secondsUntilExpiry(token), 0),
  };
}

export function refreshTokenCookie(token: string, appUrl: string): SessionCookie {
  return {
    name: REFRESH_TOKEN_COOKIE,
    value: token,
    httpOnly: true,
    secure: secure(appUrl),
    sameSite: 'lax',
    path: '/',
    maxAge: REFRESH_TOKEN_MAX_AGE,
  };
}

export function oauthStateCookie(value: string, appUrl: string): SessionCookie {
  return {
    name: OAUTH_STATE_COOKIE,
    value,
    httpOnly: true,
    secure: secure(appUrl),
    sameSite: 'lax',
    path: '/',
    maxAge: 10 * 60,
  };
}
