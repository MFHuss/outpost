import { NextResponse, type NextRequest } from 'next/server';
import { refreshTokens } from './lib/cognito';
import {
  ID_TOKEN_COOKIE,
  idTokenCookie,
  REFRESH_TOKEN_COOKIE,
  secondsUntilExpiry,
} from './lib/session';

/** Refresh a minute early so a token never expires mid-request. */
const REFRESH_MARGIN_SECONDS = 60;

/**
 * Signed-in areas. Keeps the ID token fresh using the refresh token, and sends
 * people without a session back to the welcome screen.
 */
export async function proxy(request: NextRequest) {
  const idToken = request.cookies.get(ID_TOKEN_COOKIE)?.value;
  if (idToken && secondsUntilExpiry(idToken) > REFRESH_MARGIN_SECONDS) {
    return NextResponse.next();
  }

  const refreshToken = request.cookies.get(REFRESH_TOKEN_COOKIE)?.value;
  const { COGNITO_DOMAIN, COGNITO_CLIENT_ID, APP_URL } = process.env;
  if (refreshToken && COGNITO_DOMAIN && COGNITO_CLIENT_ID && APP_URL) {
    try {
      const tokens = await refreshTokens({
        domain: COGNITO_DOMAIN,
        clientId: COGNITO_CLIENT_ID,
        refreshToken,
      });
      const cookie = idTokenCookie(tokens.id_token, APP_URL);
      // Make the new token visible to this render as well as later requests.
      request.cookies.set(ID_TOKEN_COOKIE, tokens.id_token);
      const response = NextResponse.next({ request });
      response.cookies.set(cookie);
      return response;
    } catch {
      // Fall through: the refresh token is expired or revoked.
    }
  }

  if (idToken) return NextResponse.next(); // Local mode: let the API decide.
  return NextResponse.redirect(new URL('/', request.url));
}

export const config = {
  // Not /onboarding/not-yet: by then the account has been removed.
  matcher: [
    '/onboarding',
    '/onboarding/(age|profile|area|interests|private-interests)',
    '/home/:path*',
    '/create/:path*',
    '/plans/:path*',
    '/notifications/:path*',
    '/you/:path*',
    '/e/:slug/(manage|edit)',
    '/u/:path*',
    // /c/:slug itself stays public (community pages), as do /explore and /help.
    '/c/new',
    '/c/:slug/(edit|members)',
    '/admin/:path*',
  ],
};
