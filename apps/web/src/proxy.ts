import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { refreshTokens, TokenEndpointError } from './lib/cognito';
import { contentSecurityPolicy, HSTS } from './lib/csp';
import {
  cookieNames,
  expiredCookie,
  expiredSessionCookies,
  isSecureUrl,
  secondsUntilExpiry,
  tokenCookies,
} from './lib/session';
import { needsSession } from './lib/session-routes';

/** Refresh a minute early so a token never expires mid-request. */
const REFRESH_MARGIN_SECONDS = 60;

/**
 * Every request gets the security headers. Signed-in areas also keep the token
 * fresh using the refresh token, and send people without a session back to the
 * welcome screen.
 */
export async function proxy(request: NextRequest) {
  const appUrl = process.env.APP_URL ?? '';
  const csp = contentSecurityPolicy({
    nonce: randomBytes(16).toString('base64'),
    dev: process.env.NODE_ENV === 'development',
    appUrl,
    cognitoDomain: process.env.COGNITO_DOMAIN,
    mediaOrigins: process.env.MEDIA_ORIGIN,
    uploadOrigins: process.env.UPLOAD_ORIGIN,
    mapStyleUrl: process.env.NEXT_PUBLIC_MAP_STYLE_URL,
    stripe: !!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim(),
  });

  const secured = (response: NextResponse) => {
    response.headers.set('content-security-policy', csp);
    if (isSecureUrl(appUrl)) response.headers.set('strict-transport-security', HSTS);
    return response;
  };
  // Next.js reads the nonce from the CSP on the *request* and puts it on its
  // scripts. The headers are copied when called, so cookies changed first are
  // passed on to the render.
  const carryOn = () => {
    const headers = new Headers(request.headers);
    headers.set('content-security-policy', csp);
    return secured(NextResponse.next({ request: { headers } }));
  };

  const names = cookieNames(appUrl);
  // Public pages and route handlers also keep a signed-in person's token fresh,
  // or an event link opened after an hour shows them as a visitor (or a 404 for
  // a link-only event they're going to). They never redirect. Visitors with no
  // refresh token pass straight through, and so does /auth/*, which sets and
  // clears the session itself (a refresh there could undo a sign-out).
  const path = request.nextUrl.pathname;
  const signedInArea = needsSession(path);
  if (!signedInArea && (!request.cookies.has(names.refreshToken) || path.startsWith('/auth/'))) {
    return carryOn();
  }

  const apiTokenUse = process.env.API_TOKEN_USE;
  const idToken = request.cookies.get(names.idToken)?.value;
  const remaining = idToken ? secondsUntilExpiry(idToken) : 0;
  const missingAccessToken = apiTokenUse === 'access' && !request.cookies.has(names.accessToken);
  if (remaining > REFRESH_MARGIN_SECONDS && !missingAccessToken) return carryOn();

  const refreshToken = request.cookies.get(names.refreshToken)?.value;
  const { COGNITO_DOMAIN, COGNITO_CLIENT_ID } = process.env;
  let refreshRefused = false;
  if (refreshToken && COGNITO_DOMAIN && COGNITO_CLIENT_ID && appUrl) {
    try {
      const tokens = await refreshTokens({
        domain: COGNITO_DOMAIN,
        clientId: COGNITO_CLIENT_ID,
        refreshToken,
      });
      const fresh = tokenCookies(tokens, appUrl, apiTokenUse);
      // Make the new tokens visible to this render as well as later requests.
      for (const cookie of fresh) request.cookies.set(cookie.name, cookie.value);
      const response = carryOn();
      for (const cookie of fresh) response.cookies.set(cookie);
      return response;
    } catch (error) {
      // 4xx: the refresh token is expired or revoked. Anything else may pass.
      refreshRefused = error instanceof TokenEndpointError && error.status < 500;
    }
  }

  // Not refreshed, but the token we have still works for this request.
  if (remaining > 0 && !refreshRefused) return carryOn();

  if (!signedInArea) {
    // Carry on as a visitor. A refused refresh token ends the session here too.
    if (!refreshRefused) return carryOn();
    const dead = expiredSessionCookies(appUrl);
    for (const cookie of dead) request.cookies.delete(cookie.name);
    const response = carryOn();
    for (const cookie of dead) response.cookies.set(cookie);
    return response;
  }

  // The session is over. Clear it, or the welcome page would send them back here.
  const response = NextResponse.redirect(new URL('/', request.url), 303);
  const dead = refreshRefused
    ? expiredSessionCookies(appUrl)
    : // Keep the refresh token: Cognito may only have been unreachable.
      [names.idToken, names.accessToken].map((name) => expiredCookie(name, appUrl));
  for (const cookie of dead) response.cookies.set(cookie);
  return secured(response);
}

export const config = {
  // Everything except build output, which is static and needs no policy.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
