import { NextResponse, type NextRequest } from 'next/server';
import { authorizeUrl, createPkce, type IdentityProvider } from '@/lib/cognito';
import { env } from '@/lib/env';
import { isSameOrigin } from '@/lib/same-origin';
import {
  cookieNames,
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
 *
 * No `next` keeps the one already saved: the proxy saves the page someone was sent away from,
 * and a failed or cancelled sign-in lands on the welcome page, whose buttons carry none.
 * Signing out on purpose is what forgets it (signedOutCookies).
 */
export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const fresh = params.get('fresh') === '1' || afterConflict(request);
  return start(params.get('next'), params.get('with'), fresh, 307);
}

/**
 * The last sign-in hit the "email used with another method" refusal (E013): ask Cognito for a
 * new login, so the person can choose the other method even if its /logout did not finish.
 */
function afterConflict(request: NextRequest): boolean {
  return request.cookies.has(cookieNames(env().APP_URL).conflict);
}

/**
 * The Sign in buttons post the way back in the form body, so a path with an invite token in it
 * never sits in a URL (request logs, history). The way back is taken from this site only: a post
 * we can't place (another site, or a browser that sent neither Origin nor Sec-Fetch-Site) still
 * starts a plain sign-in, like the GET, rather than a dead end, but saves no page.
 */
export async function POST(request: NextRequest) {
  const fresh = afterConflict(request);
  if (!isSameOrigin(request.headers, env().APP_URL)) return start(null, null, fresh, 303);
  const form = await request.formData().catch(() => null);
  const field = (name: string) => {
    const value = form?.get(name);
    return typeof value === 'string' ? value : null;
  };
  return start(field('next'), field('with'), fresh, 303);
}

function start(rawNext: string | null, rawWith: string | null, fresh: boolean, status: 303 | 307) {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  const next = safeNextPath(rawNext);
  const remember = (response: NextResponse) => {
    if (next) response.cookies.set(nextPathCookie(next, APP_URL));
    // Other sites learn nothing of the page this started from (an invite link, say).
    response.headers.set('referrer-policy', 'no-referrer');
    return response;
  };
  if (AUTH_MODE === 'local') {
    return remember(NextResponse.redirect(new URL('/auth/local', APP_URL), status));
  }

  const { verifier, challenge, state, nonce } = createPkce();
  const provider = PROVIDERS[rawWith ?? ''];
  const response = NextResponse.redirect(
    authorizeUrl({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      redirectUri: new URL('/auth/callback', APP_URL).toString(),
      state,
      nonce,
      challenge,
      provider,
      freshSignIn: fresh,
    }),
    status,
  );
  const cookieName = oauthCookieName(state, APP_URL)!;
  const saved = JSON.stringify({ state, verifier, nonce });
  response.cookies.set(oauthStateCookie(cookieName, saved, APP_URL));
  return remember(response);
}
