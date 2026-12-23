import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { exchangeCode } from '@/lib/cognito';
import { env } from '@/lib/env';
import { verifyIdToken } from '@/lib/id-token';
import {
  cookieNames,
  expiredCookie,
  nextPathCookie,
  OAUTH_COOKIE_PATH,
  oauthCookieName,
  safeNextPath,
  tokenCookies,
} from '@/lib/session';

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function GET(request: NextRequest) {
  const { APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID, COGNITO_USER_POOL_ID, API_TOKEN_USE } = env();
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const cookieName = state ? oauthCookieName(state, APP_URL) : null;
  // The state cookie is single use, whether sign-in worked or not.
  const finish = (response: NextResponse) => {
    if (cookieName) response.cookies.set(expiredCookie(cookieName, APP_URL, OAUTH_COOKIE_PATH));
    return response;
  };
  const failed = () => finish(NextResponse.redirect(new URL('/?signIn=failed', APP_URL)));

  const stored = cookieName ? request.cookies.get(cookieName)?.value : undefined;
  if (!code || !state || !stored) return failed();

  try {
    const saved = JSON.parse(stored) as { state: string; verifier: string; nonce: string };
    if (!sameString(saved.state, state)) return failed();

    const tokens = await exchangeCode({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      redirectUri: new URL('/auth/callback', APP_URL).toString(),
      code,
      verifier: saved.verifier,
    });
    await verifyIdToken(tokens.id_token, {
      userPoolId: COGNITO_USER_POOL_ID!,
      clientId: COGNITO_CLIENT_ID!,
      nonce: saved.nonce,
    });
    const response = NextResponse.redirect(new URL('/onboarding', APP_URL));
    for (const cookie of tokenCookies(tokens, APP_URL, API_TOKEN_USE)) {
      response.cookies.set(cookie);
    }
    // Signed in now: the page to come back to may wait through onboarding.
    const back = safeNextPath(request.cookies.get(cookieNames(APP_URL).nextPath)?.value);
    if (back) response.cookies.set(nextPathCookie(back, APP_URL, 'signed-in'));
    // A finished sign-in settles an earlier method conflict (E013); onboarding sets it again
    // if this one is refused the same way.
    response.cookies.set(expiredCookie(cookieNames(APP_URL).conflict, APP_URL));
    // "Not now" to a policy lasts until the next sign-in, which is this one (ADR 0052).
    response.cookies.set(expiredCookie(cookieNames(APP_URL).policyLater, APP_URL));
    return finish(response);
  } catch {
    return failed();
  }
}
