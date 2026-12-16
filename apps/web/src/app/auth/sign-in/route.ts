import { NextResponse, type NextRequest } from 'next/server';
import { authorizeUrl, createPkce, type IdentityProvider } from '@/lib/cognito';
import { env } from '@/lib/env';
import {
  cookieNames,
  expiredCookie,
  nextPathCookie,
  oauthCookieName,
  oauthStateCookie,
  safeNextPath,
} from '@/lib/session';

const PROVIDERS: Record<string, IdentityProvider> = { google: 'Google', apple: 'SignInWithApple' };

/**
 * Screen 1.2 entry point. `?with=google|apple` skips straight to that provider;
 * `?next=/e/...` brings the person back there once they're signed up.
 * `?fresh=1` asks for a new sign-in, for the staff console (ADR 0054).
 */
export function GET(request: NextRequest) {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  const next = safeNextPath(request.nextUrl.searchParams.get('next'));
  const remember = (response: NextResponse) => {
    // No `next`: forget one left from an earlier sign-in, or it would win over Home.
    response.cookies.set(
      next ? nextPathCookie(next, APP_URL) : expiredCookie(cookieNames(APP_URL).nextPath, APP_URL),
    );
    return response;
  };
  if (AUTH_MODE === 'local') {
    return remember(NextResponse.redirect(new URL('/auth/local', APP_URL)));
  }

  const { verifier, challenge, state, nonce } = createPkce();
  const provider = PROVIDERS[request.nextUrl.searchParams.get('with') ?? ''];
  const response = NextResponse.redirect(
    authorizeUrl({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      redirectUri: new URL('/auth/callback', APP_URL).toString(),
      state,
      nonce,
      challenge,
      provider,
      freshSignIn: request.nextUrl.searchParams.get('fresh') === '1',
    }),
  );
  const cookieName = oauthCookieName(state, APP_URL)!;
  const saved = JSON.stringify({ state, verifier, nonce });
  response.cookies.set(oauthStateCookie(cookieName, saved, APP_URL));
  return remember(response);
}
