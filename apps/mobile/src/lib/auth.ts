// Sign-in and sign-out. Screens 1.2 and 1.3 are Cognito's managed login in M1
// (ADR 0016), opened in the system browser with the authorization code flow
// and PKCE; the app keeps the tokens in the platform keystore.
// UNVERIFIED against a live user pool: the AWS account doesn't exist yet.
import * as AuthSession from 'expo-auth-session';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import type { QueryClient } from '@tanstack/react-query';
import {
  cognitoDiscovery,
  logoutUrl,
  SCOPES,
  SIGN_OUT_URI,
  type IdentityProvider,
} from './cognito';
import { config } from './config';
import { logWarning } from './log';
import {
  base64UrlFromBytes,
  idTokenProblem,
  RANDOM_BYTES,
  revocationFor,
  type Revocation,
} from './oidc';
import { unregisterThisDevice } from './push';
import {
  clearSession,
  currentSession,
  fetchLocalToken,
  logoutDone,
  logoutOwed,
  saveSession,
} from './session';

export type SignInResult = { ok: true } | { ok: false; reason: 'cancelled' | 'failed' };

/** Local development only: any email, no code, no email sent. */
export async function signInLocal(email: string): Promise<SignInResult> {
  try {
    const normalized = email.trim().toLowerCase();
    const idToken = await fetchLocalToken(normalized);
    await saveSession({ idToken, refreshToken: null, localEmail: normalized });
    return { ok: true };
  } catch (e) {
    logWarning('Local sign-in failed', e);
    return { ok: false, reason: 'failed' };
  }
}

/** `outpost://auth/callback` in a development or store build (Expo Go uses its own scheme). */
export function cognitoRedirectUri(): string {
  return AuthSession.makeRedirectUri({ scheme: 'outpost', path: 'auth/callback' });
}

export async function signInCognito(provider?: IdentityProvider): Promise<SignInResult> {
  const { domain, clientId } = config.cognito;
  if (!domain || !clientId) {
    logWarning('EXPO_PUBLIC_COGNITO_DOMAIN and EXPO_PUBLIC_COGNITO_CLIENT_ID must be set');
    return { ok: false, reason: 'failed' };
  }
  // A logout is owed when the last session ended without /logout having opened, so the
  // managed login's cookie may still be there. prompt=login makes Cognito ask who is
  // signing in anyway; the person is never held up. UNVERIFIED: AWS documents it for
  // managed login only, and the pool uses the classic hosted UI (version 1).
  const logoutIsOwed = await logoutOwed();
  const discovery = cognitoDiscovery(domain);
  const redirectUri = cognitoRedirectUri();
  // expo-auth-session 57 checks the returned state itself (state_mismatch in
  // AuthRequest.parseReturnUrl) and uses S256 PKCE by default; its own state is 10
  // characters, so pass one with the web's 16 bytes. The nonce ties the ID token to
  // this attempt (MOB-6), as on the web.
  const nonce = base64UrlFromBytes(Crypto.getRandomBytes(RANDOM_BYTES));
  try {
    const request = new AuthSession.AuthRequest({
      clientId,
      redirectUri,
      scopes: SCOPES,
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
      codeChallengeMethod: AuthSession.CodeChallengeMethod.S256,
      state: base64UrlFromBytes(Crypto.getRandomBytes(RANDOM_BYTES)),
      extraParams: {
        nonce,
        ...(provider ? { identity_provider: provider } : {}),
        ...(logoutIsOwed ? { prompt: 'login' } : {}),
      },
    });
    const result = await request.promptAsync(discovery);
    if (result.type === 'cancel' || result.type === 'dismiss')
      return { ok: false, reason: 'cancelled' };
    if (result.type !== 'success' || !result.params.code) return { ok: false, reason: 'failed' };

    const tokens = await AuthSession.exchangeCodeAsync(
      {
        clientId,
        code: result.params.code,
        redirectUri,
        extraParams: request.codeVerifier ? { code_verifier: request.codeVerifier } : {},
      },
      discovery,
    );
    if (!tokens.idToken) return { ok: false, reason: 'failed' };
    const problem = idTokenProblem(tokens.idToken, { nonce, clientId });
    if (problem) {
      logWarning('Cognito sign-in refused the ID token', { code: problem });
      return { ok: false, reason: 'failed' };
    }
    await saveSession({
      idToken: tokens.idToken,
      refreshToken: tokens.refreshToken ?? null,
      localEmail: null,
    });
    // Only a finished sign-in settles it: a cancelled one keeps the flag for the next try.
    await logoutDone();
    return { ok: true };
  } catch (e) {
    logWarning('Cognito sign-in failed', e);
    return { ok: false, reason: 'failed' };
  }
}

/**
 * Opens the managed login's /logout page so its cookie is dropped. True only when the
 * browser returned through the sign-out redirect, which is the page really having opened.
 * That `success` is what Android's Custom Tabs return for it is UNVERIFIED.
 */
export async function openLogout(domain: string, clientId: string): Promise<boolean> {
  const result = await WebBrowser.openAuthSessionAsync(
    logoutUrl(domain, clientId),
    SIGN_OUT_URI,
  ).catch(() => null);
  return result?.type === 'success';
}

/** Screen 9.8. Stops this phone's pushes, revokes the refresh token, clears local state. */
export async function signOut(
  queryClient: QueryClient,
  options: { skipPush?: boolean; revoke?: Revocation | null } = {},
): Promise<void> {
  // Read the session first: a 401 during the push unregister clears it, and the refresh
  // token must still be revoked and the managed login ended after that. A caller that
  // unregistered push itself passes what it captured before doing so.
  const revoke = options.revoke !== undefined ? options.revoke : sessionRevocation();
  // A refused unregister (a suspended account) must never stop the sign-out.
  if (!options.skipPush) await unregisterThisDevice().catch(() => {});
  let loggedOut = false;
  if (revoke) {
    await revokeRefreshToken(revoke);
    // End the managed login's browser session too, or the next sign-in skips the login
    // page. If the page did not really open (cancelled, failed, offline), the logout stays
    // owed and is retried before the next sign-in.
    loggedOut = await openLogout(revoke.domain, revoke.clientId);
  }
  await clearSession({ loggedOut });
  queryClient.clear();
}

/**
 * Sign-out for the retry screen, which shows when the app cannot reach the API: clears
 * this phone at once and tries the refresh-token revoke afterwards, without the browser
 * step, so it works offline.
 */
export async function signOutOffline(queryClient: QueryClient): Promise<void> {
  const revoke = sessionRevocation();
  await clearSession();
  queryClient.clear();
  if (revoke) void revokeRefreshToken(revoke);
}

/**
 * Settings' sign-out (screen 9.8): unregisters push first so a network failure can be
 * offered as a retry while the session still exists. A refusal (a suspended account,
 * or a 401 that has already cleared the session) is not a failure to retry. `revoke` is
 * captured before the unregister, so a 401 there cannot skip the revoke and /logout.
 */
export async function signOutWithPushCheck(
  queryClient: QueryClient,
  revoke: Revocation | null = sessionRevocation(),
): Promise<'pushFailed' | 'signedOut'> {
  if ((await unregisterThisDevice()) === 'failed') return 'pushFailed';
  await signOut(queryClient, { skipPush: true, revoke });
  return 'signedOut';
}

/** What to revoke for the current session, captured before anything can clear it. */
export function sessionRevocation(): Revocation | null {
  return revocationFor(currentSession(), config.cognito);
}

/**
 * Ends a refresh token at Cognito, so a copy of it stops working. Best effort, like the
 * web's: never throws. Used on sign-out and on the under-18 path (MOB-6, WEB-3).
 */
export async function revokeRefreshToken(revoke: Revocation): Promise<void> {
  await AuthSession.revokeAsync(
    { token: revoke.token, clientId: revoke.clientId },
    cognitoDiscovery(revoke.domain),
  ).catch((e: unknown) => logWarning('Revoking the refresh token failed', e));
}

export { setPendingPath, takePendingPath } from './pending-path';
