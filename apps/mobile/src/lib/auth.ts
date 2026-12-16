// Sign-in and sign-out. Screens 1.2 and 1.3 are Cognito's managed login in M1
// (ADR 0016), opened in the system browser with the authorization code flow
// and PKCE; the app keeps the tokens in the platform keystore.
// UNVERIFIED against a live user pool: the AWS account doesn't exist yet.
import * as AuthSession from 'expo-auth-session';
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
import { unregisterThisDevice } from './push';
import { clearSession, currentSession, fetchLocalToken, saveSession } from './session';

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
  const discovery = cognitoDiscovery(domain);
  const redirectUri = cognitoRedirectUri();
  try {
    const request = new AuthSession.AuthRequest({
      clientId,
      redirectUri,
      scopes: SCOPES,
      responseType: AuthSession.ResponseType.Code,
      usePKCE: true,
      extraParams: provider ? { identity_provider: provider } : {},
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
    await saveSession({
      idToken: tokens.idToken,
      refreshToken: tokens.refreshToken ?? null,
      localEmail: null,
    });
    return { ok: true };
  } catch (e) {
    logWarning('Cognito sign-in failed', e);
    return { ok: false, reason: 'failed' };
  }
}

/** Screen 9.8. Stops this phone's pushes, revokes the refresh token, clears local state. */
export async function signOut(
  queryClient: QueryClient,
  options: { skipPush?: boolean } = {},
): Promise<void> {
  const session = currentSession();
  // A refused unregister (a suspended account) must never stop the sign-out.
  if (!options.skipPush) await unregisterThisDevice().catch(() => {});
  if (session?.refreshToken && config.cognito.domain && config.cognito.clientId) {
    const discovery = cognitoDiscovery(config.cognito.domain);
    await AuthSession.revokeAsync(
      { token: session.refreshToken, clientId: config.cognito.clientId },
      discovery,
    ).catch((e: unknown) => logWarning('Revoking the refresh token failed', e));
    // End the managed login's browser session too, or the next sign-in skips the login page.
    await WebBrowser.openAuthSessionAsync(
      logoutUrl(config.cognito.domain, config.cognito.clientId),
      SIGN_OUT_URI,
    ).catch(() => {});
  }
  await clearSession();
  queryClient.clear();
}

/** Where to go after sign-in and onboarding, e.g. the event someone opened from a link. */
let pendingPath: string | null = null;

export function setPendingPath(path: string | null) {
  pendingPath = path && path.startsWith('/') && !path.startsWith('//') ? path : null;
}

export function takePendingPath(): string | null {
  const p = pendingPath;
  pendingPath = null;
  return p;
}
