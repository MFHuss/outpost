// The signed-in session: tokens in the platform keystore (expo-secure-store),
// mirrored in memory for requests. A plain store rather than React state, so
// the API client can read it outside components.
//
// Cognito: the ID token goes to the API (ADR 0016); the refresh token renews it
// shortly before expiry. Local mode: the API's own test token, re-minted from
// the stored email when it runs out (dev only; the API refuses local tokens
// outside APP_ENV=local).
import * as AuthSession from 'expo-auth-session';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { cognitoDiscovery } from './cognito';
import { config } from './config';
import { needsRefresh, secondsUntilExpiry } from './jwt';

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
let status: SessionStatus = 'loading';
let refreshing: Promise<string | undefined> | null = null;
const listeners = new Set<() => void>();
const clearedListeners = new Set<() => void>();

/**
 * Runs whenever the session ends: sign-out, a token the API refused (401), a
 * refresh that failed after expiry, or the under-18 path. The root layout drops
 * the query cache here, so the next person to sign in on this phone never sees
 * the last person's data (mobile review MOB-1).
 */
export function onSessionCleared(listener: () => void) {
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

export function hasSession(): boolean {
  return current !== null;
}

/** Reads the stored session at startup. */
export async function restoreSession(): Promise<void> {
  try {
    const [idToken, refreshToken, localEmail] = await Promise.all([
      SecureStore.getItemAsync(KEYS.idToken),
      SecureStore.getItemAsync(KEYS.refreshToken),
      SecureStore.getItemAsync(KEYS.localEmail),
    ]);
    current = idToken ? { idToken, refreshToken, localEmail } : null;
  } catch (e) {
    console.warn('Could not read the stored session', e);
    current = null;
  }
  emit(current ? 'signedIn' : 'signedOut');
}

export async function saveSession(session: Session): Promise<void> {
  current = session;
  await Promise.all([
    SecureStore.setItemAsync(KEYS.idToken, session.idToken),
    session.refreshToken
      ? SecureStore.setItemAsync(KEYS.refreshToken, session.refreshToken)
      : SecureStore.deleteItemAsync(KEYS.refreshToken),
    session.localEmail
      ? SecureStore.setItemAsync(KEYS.localEmail, session.localEmail)
      : SecureStore.deleteItemAsync(KEYS.localEmail),
  ]);
  emit('signedIn');
}

export async function clearSession(): Promise<void> {
  current = null;
  refreshing = null;
  clearedListeners.forEach((l) => {
    try {
      l();
    } catch (e) {
      console.warn('A session-cleared listener failed', e);
    }
  });
  await Promise.all(Object.values(KEYS).map((k) => SecureStore.deleteItemAsync(k))).catch(() => {});
  emit('signedOut');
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
  if (!res.ok) throw new Error(`local-auth/token returned ${res.status}`);
  const body = (await res.json()) as { idToken?: string };
  if (!body.idToken) throw new Error('local-auth/token returned no token');
  return body.idToken;
}

async function refresh(session: Session): Promise<string | undefined> {
  try {
    if (session.localEmail) {
      const idToken = await fetchLocalToken(session.localEmail);
      await saveSession({ ...session, idToken });
      return idToken;
    }
    if (session.refreshToken && config.cognito.domain && config.cognito.clientId) {
      const tokens = await AuthSession.refreshAsync(
        { clientId: config.cognito.clientId, refreshToken: session.refreshToken },
        cognitoDiscovery(config.cognito.domain),
      );
      if (!tokens.idToken) throw new Error('Refresh returned no ID token');
      // Cognito returns a new refresh token only when rotation is on.
      await saveSession({
        ...session,
        idToken: tokens.idToken,
        refreshToken: tokens.refreshToken ?? session.refreshToken,
      });
      return tokens.idToken;
    }
  } catch (e) {
    console.warn('Token refresh failed', e);
    // Offline or a blip: keep using the old token while it still works.
    if (secondsUntilExpiry(session.idToken) > 0) return session.idToken;
    await clearSession();
    return undefined;
  }
  return secondsUntilExpiry(session.idToken) > 0 ? session.idToken : undefined;
}

/** The ID token for the next request, renewed first if it's about to expire. */
export async function getValidToken(): Promise<string | undefined> {
  const session = current;
  if (!session) return undefined;
  if (!needsRefresh(session.idToken)) return session.idToken;
  refreshing ??= refresh(session).finally(() => {
    refreshing = null;
  });
  return refreshing;
}
