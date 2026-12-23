// The signed-in session: tokens in the platform keystore (expo-secure-store),
// mirrored in memory for requests. A plain store rather than React state, so
// the API client can read it outside components.
//
// Cognito: the ID token goes to the API (ADR 0016); the refresh token renews it
// shortly before expiry. Local mode: the API's own test token, re-minted from
// the stored email when it runs out (dev only; the API refuses local tokens
// outside APP_ENV=local).
import * as AuthSession from 'expo-auth-session';
import { useSyncExternalStore } from 'react';
import { cognitoDiscovery } from './cognito';
import { config } from './config';
import { noteReached, REQUEST_TIMEOUT_MS, UnreachableError } from './fetch-timeout';
import { needsRefresh, secondsUntilExpiry } from './jwt';
import { logWarning } from './log';
import { deleteSecure, readSecure, writeSecure } from './secure-store';

export interface Session {
  idToken: string;
  refreshToken: string | null;
  /** Local mode only: lets a dev session renew without signing in again. */
  localEmail: string | null;
}

export type SessionStatus = 'loading' | 'signedIn' | 'signedOut';

const KEYS = {
  idToken: 'outpost.idToken',
  refreshToken: 'outpost.refreshToken',
  localEmail: 'outpost.localEmail',
} as const;

let current: Session | null = null;
let lastEndRefused = false;
/** Counts session ends, so slow work can tell the session it started under has gone. */
let epoch = 0;
let status: SessionStatus = 'loading';
let refreshing: Promise<string | undefined> | null = null;
let refreshingSince = 0;
/** A refresh unanswered for this long no longer keeps a new one from starting. */
const REFRESH_STALE_MS = 60_000;
const listeners = new Set<() => void>();

/** How a session ended, for the listeners below. */
export interface SessionEnd {
  /**
   * The account is gone (its deletion was confirmed, or the API answered `account_deleted`).
   * True once per session, however many requests hear it, so the person is told once.
   */
  accountDeleted: boolean;
  /** The API or Cognito ended it, not the person: they are likely to sign in again. */
  refused: boolean;
}
const clearedListeners = new Set<(end: SessionEnd) => void>();

/**
 * Runs whenever the session ends: sign-out, a token the API refused (401), a
 * refresh that failed after expiry, or the under-18 path. The root layout drops
 * the query cache here, so the next person to sign in on this phone never sees
 * the last person's data (mobile review MOB-1).
 */
export function onSessionCleared(listener: (end: SessionEnd) => void) {
  clearedListeners.add(listener);
  return () => clearedListeners.delete(listener);
}

function emit(next: SessionStatus) {
  status = next;
  listeners.forEach((l) => l());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSessionStatus(): SessionStatus {
  return useSyncExternalStore(subscribe, () => status);
}

/**
 * Where to start again after the status changed, or null to leave the screens alone.
 * Home once the person has just signed in (signed out before), as opposed to a session
 * restored at start-up (loading before): a link opened from cold while signed in still lands
 * on its own screen. Welcome once the session was refused, or an event page would stay
 * readable. The other ways out (sign-out, under 18) choose their own screen.
 */
export function startPath(previous: SessionStatus, next: SessionStatus): '/' | '/welcome' | null {
  if (previous === 'signedOut' && next === 'signedIn') return '/';
  return previous === 'signedIn' && next === 'signedOut' && lastEndRefused ? '/welcome' : null;
}

export function hasSession(): boolean {
  return current !== null;
}

/** Reads the stored session at startup. */
export async function restoreSession(): Promise<void> {
  try {
    const [idToken, refreshToken, localEmail] = await Promise.all([
      readSecure(KEYS.idToken),
      readSecure(KEYS.refreshToken),
      readSecure(KEYS.localEmail),
    ]);
    // A missing ID token alone is not a sign-out: with a refresh token (or a local
    // email) left, the first request renews it, and only a refusal signs out.
    current =
      idToken || refreshToken || localEmail
        ? { idToken: idToken ?? '', refreshToken, localEmail }
        : null;
  } catch (e) {
    logWarning('Could not read the stored session', e);
    current = null;
  }
  emit(current ? 'signedIn' : 'signedOut');
}

export async function saveSession(session: Session): Promise<void> {
  current = session;
  await Promise.all([
    writeSecure(KEYS.idToken, session.idToken),
    session.refreshToken
      ? writeSecure(KEYS.refreshToken, session.refreshToken)
      : deleteSecure(KEYS.refreshToken),
    session.localEmail
      ? writeSecure(KEYS.localEmail, session.localEmail)
      : deleteSecure(KEYS.localEmail),
  ]);
  // Ended or replaced while it was being written: that change sets the status.
  if (current === session) emit('signedIn');
}

// Set when a Cognito session ended without the managed login's /logout page having been
// opened. That page holds a cookie in the phone's browser; until /logout has really opened,
// the next person to tap Sign in would be signed straight into the last person's account.
// Kept in the keystore so it survives an app restart.
const LOGOUT_OWED_KEY = 'outpost.logoutOwed';

/** True when the managed login's /logout page is still to be opened before the next sign-in. */
export async function logoutOwed(): Promise<boolean> {
  return !!(await readSecure(LOGOUT_OWED_KEY).catch(() => null));
}

export async function logoutDone(): Promise<void> {
  await deleteSecure(LOGOUT_OWED_KEY).catch(() => {});
}

// Set with the logout above, but cleared only when the website's own session has really been
// ended in the in-app browser (E015): a sign-in does not end it, so the next person's "open
// the website" would land in the last person's web account. Keystore, like the flag above.
const WEB_LOGOUT_OWED_KEY = 'outpost.webLogoutOwed';

/** True when the website's session in the in-app browser may still be the last person's. */
export async function webLogoutOwed(): Promise<boolean> {
  return !!(await readSecure(WEB_LOGOUT_OWED_KEY).catch(() => null));
}

export async function webLogoutDone(): Promise<void> {
  await deleteSecure(WEB_LOGOUT_OWED_KEY).catch(() => {});
}

/**
 * Ends the session. A Cognito session leaves a logout owed (managed login and website) unless
 * the caller has just opened the sign-out page (`loggedOut`); local-mode sessions have no
 * managed login. `refused`: the API or Cognito ended it, not the person.
 */
export async function clearSession(
  options: { loggedOut?: boolean; accountDeleted?: boolean; refused?: boolean } = {},
): Promise<void> {
  const owe =
    !options.loggedOut && current !== null && !current.localEmail && !!config.cognito.domain;
  const end: SessionEnd = {
    accountDeleted: !!options.accountDeleted && current !== null,
    refused: !!options.refused && !options.accountDeleted,
  };
  if (current) lastEndRefused = !!options.refused;
  current = null;
  refreshing = null;
  epoch += 1;
  clearedListeners.forEach((l) => {
    try {
      l(end);
    } catch (e) {
      logWarning('A session-cleared listener failed', e);
    }
  });
  // The debts first, then the tokens: if the app is killed in between, the next start finds
  // the tokens (and ends the session again) or finds the debts, never neither. If the keystore
  // write fails, the tokens are deleted anyway and no flag is left, on purpose: keeping them
  // would mean the sign-out never happened.
  if (owe) {
    await Promise.all([
      writeSecure(LOGOUT_OWED_KEY, '1').catch(() => {}),
      writeSecure(WEB_LOGOUT_OWED_KEY, '1').catch(() => {}),
    ]);
  }
  await Promise.all(Object.values(KEYS).map((k) => deleteSecure(k))).catch(() => {});
  if (!owe && options.loggedOut) {
    // The sign-out page ends the website's session and then the managed login's.
    await logoutDone();
    await webLogoutDone();
  }
  emit('signedOut');
}

/**
 * Marks the session as it is now. `sessionStillCurrent(mark)` is false once it has ended
 * (or none existed), so work that began under it, such as a push registration, can stop
 * before it touches the API or the keystore.
 */
export function sessionMark(): number | null {
  return current ? epoch : null;
}

export function sessionStillCurrent(mark: number | null): boolean {
  return mark !== null && current !== null && mark === epoch;
}

export function currentSession(): Session | null {
  return current;
}

/** POST /local-auth/token (excluded from the OpenAPI document, so plain fetch). */
export async function fetchLocalToken(email: string): Promise<string> {
  const res = await fetch(`${config.apiUrl}/local-auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (res.status >= 400 && res.status < 500)
    throw new RefreshRefused(`local-auth/token ${res.status}`);
  if (!res.ok) throw new RefreshNoToken(`local-auth/token returned ${res.status}`);
  const body = (await res.json()) as { idToken?: string };
  if (!body.idToken) throw new RefreshNoToken('local-auth/token returned no token');
  return body.idToken;
}

async function refresh(session: Session): Promise<string | undefined> {
  // The network call can outlast the session (sign-out, another sign-in) or a newer refresh.
  // Its answer is stored, or ends the session, only while `current` is still the very object
  // it started from. Otherwise a newer token of the same session is the answer, if there is one.
  const mark = sessionMark();
  const newer = () => (sessionStillCurrent(mark) ? current?.idToken : undefined);
  let answered = false;
  try {
    if (session.localEmail) {
      const idToken = await fetchLocalToken(session.localEmail);
      answered = true;
      if (current !== session) return newer();
      await saveSession({ ...session, idToken });
      return idToken;
    }
    if (session.refreshToken && config.cognito.domain && config.cognito.clientId) {
      const tokens = await AuthSession.refreshAsync(
        { clientId: config.cognito.clientId, refreshToken: session.refreshToken },
        cognitoDiscovery(config.cognito.domain),
      );
      answered = true;
      if (current !== session) return newer();
      // expo-auth-session never checks the HTTP status, so a 5xx or 429 with a JSON body
      // and no `error` key arrives here as a token answer. Only an answer that looks like
      // a real one (an access token but no ID token) is a refusal, so an expired session
      // ends rather than showing the retry screen for good; anything else may be a blip.
      if (!tokens.idToken) {
        if (tokens.accessToken) throw new RefreshRefused('Refresh returned no ID token');
        throw new Error('Refresh answer was not a token answer');
      }
      // Cognito returns a new refresh token only when rotation is on.
      await saveSession({
        ...session,
        idToken: tokens.idToken,
        refreshToken: tokens.refreshToken ?? session.refreshToken,
      });
      return tokens.idToken;
    }
  } catch (e) {
    logWarning('Token refresh failed', e);
    // The session has moved on meanwhile: a refusal now says nothing about the current one.
    if (current !== session) return newer();
    // Offline or a blip: keep using the old token while it still works.
    if (secondsUntilExpiry(session.idToken) > 0) return session.idToken;
    // Only a refusal ends the session. Offline, a 5xx or a throttle keeps the stored
    // refresh token, and the request fails with a retryable error instead.
    if (refreshRefused(e)) {
      await clearSession({ refused: true });
      return undefined;
    }
    // Only without any answer is it the connection. These errors are answers too: a 5xx page,
    // for one, is not JSON.
    answered ||=
      e instanceof RefreshNoToken ||
      e instanceof AuthSession.TokenError ||
      e instanceof SyntaxError;
    noteReached(answered);
    throw answered ? new RefreshUnavailable() : new UnreachableError(e);
  }
  return secondsUntilExpiry(session.idToken) > 0 ? session.idToken : undefined;
}

/** The token endpoint refused the refresh token (revoked, expired, wrong client). */
export class RefreshRefused extends Error {}

/** Local sign-in answered without a token, but refused nothing (a 5xx). */
class RefreshNoToken extends Error {}

/** The refresh got no usable answer (a 5xx, a throttle): the session is kept. */
export class RefreshUnavailable extends Error {
  constructor() {
    super('Could not renew the session; try again');
  }
}

// OAuth error codes that mean "try later" rather than "this token is finished".
const TRANSIENT_OAUTH_ERRORS = new Set(['server_error', 'temporarily_unavailable', 'slow_down']);

/**
 * expo-auth-session throws TokenError (a CodedError with the OAuth `error` as its
 * code) when the token endpoint answers with an error body, e.g. invalid_grant.
 * Anything else (a network TypeError, a body that is not JSON) is not a refusal.
 */
export function refreshRefused(e: unknown): boolean {
  if (e instanceof RefreshRefused) return true;
  if (!(e instanceof AuthSession.TokenError)) return false;
  return !TRANSIENT_OAUTH_ERRORS.has(e.code);
}

/** The ID token for the next request, renewed first if it's about to expire. */
export async function getValidToken(): Promise<string | undefined> {
  const session = current;
  if (!session) return undefined;
  if (!needsRefresh(session.idToken)) return session.idToken;
  if (!refreshing || Date.now() - refreshingSince >= REFRESH_STALE_MS) {
    const attempt: Promise<string | undefined> = refresh(session).finally(() => {
      // A later session may have started its own refresh since this one was dropped.
      if (refreshing === attempt) refreshing = null;
    });
    refreshing = attempt;
    refreshingSince = Date.now();
  }
  return waitFor(refreshing);
}

/**
 * Waits for a refresh as long as for any request. Giving up cancels nothing: the refresh goes
 * on, still stores a late answer (it may carry a new refresh token), and later requests join it.
 */
function waitFor(attempt: Promise<string | undefined>): Promise<string | undefined> {
  const mark = sessionMark();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!sessionStillCurrent(mark)) return resolve(undefined);
      // As after a failed refresh: the token at hand is used while it still works.
      if (current && secondsUntilExpiry(current.idToken) > 0) return resolve(current.idToken);
      noteReached(false);
      reject(new UnreachableError('The token refresh got no answer in time'));
    }, REQUEST_TIMEOUT_MS);
    attempt.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
