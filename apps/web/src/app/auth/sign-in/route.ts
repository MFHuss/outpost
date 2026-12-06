import { NextResponse, type NextRequest } from 'next/server';
import { authorizeUrl, createPkce, type IdentityProvider } from '@/lib/cognito';
import { env } from '@/lib/env';
import { nextPathCookie, oauthStateCookie, safeNextPath } from '@/lib/session';

const PROVIDERS: Record<string, IdentityProvider> = { google: 'Google', apple: 'SignInWithApple' };

/**
 * Screen 1.2 entry point. `?with=google|apple` skips straight to that provider;
 * `?next=/e/...` brings the person back there once they're signed up.
 */
export function GET(request: NextRequest) {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  const next = safeNextPath(request.nextUrl.searchParams.get('next'));
  const remember = (response: NextResponse) => {
    if (next) response.cookies.set(nextPathCookie(next, APP_URL));
    return response;
  };
  if (AUTH_MODE === 'local') {
    return remember(NextResponse.redirect(new URL('/auth/local', APP_URL)));
  }

  const { verifier, challenge, state } = createPkce();
  const provider = PROVIDERS[request.nextUrl.searchParams.get('with') ?? ''];
  const response = NextResponse.redirect(
    authorizeUrl({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      redirectUri: new URL('/auth/callback', APP_URL).toString(),
      state,
      challenge,
      provider,
    }),
  );
  response.cookies.set(oauthStateCookie(JSON.stringify({ state, verifier }), APP_URL));
  return remember(response);
}
