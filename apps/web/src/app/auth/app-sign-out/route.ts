import { NextResponse, type NextRequest } from 'next/server';
import { logoutUrl, revokeRefreshToken } from '@/lib/cognito';
import { env } from '@/lib/env';
import { cookieNames, signedOutCookies } from '@/lib/session';

/** Where the mobile app waits for its sign-out to come back (registered on the app client). */
const APP_SIGNED_OUT_URI = 'outpost://auth/signed-out';

/**
 * The mobile app's sign-out (E015). The app's links to this site open in the phone's in-app
 * browser, which keeps this site's cookie session after the app signs out. The app opens this
 * page in that browser: it ends this site's session there, then forwards to the managed login's
 * /logout, which returns to the app. It never signs anyone in: it only clears cookies, and the
 * way back is fixed, never taken from the request.
 *
 * A GET, because the app can only open an address. Only a page opened directly counts
 * (Sec-Fetch-Site `none`: the app, the address bar, a bookmark), so a link, image or form on
 * another site can't sign someone out. Anything else, including a browser that sends no
 * Sec-Fetch-Site, is sent to the welcome page with nothing changed; the app then keeps the
 * sign-out owed and tries again before the next sign-in. UNVERIFIED on a device: that Custom
 * Tabs and iOS's sign-in browser send `none` for a page the app opens.
 */
export async function GET(request: NextRequest) {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  if (request.headers.get('sec-fetch-site') !== 'none') {
    return NextResponse.redirect(new URL('/', APP_URL), 303);
  }

  const refreshToken = request.cookies.get(cookieNames(APP_URL).refreshToken)?.value;
  if (AUTH_MODE === 'cognito' && refreshToken) {
    await revokeRefreshToken({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      refreshToken,
    });
  }
  const target =
    AUTH_MODE === 'cognito'
      ? logoutUrl({
          domain: COGNITO_DOMAIN!,
          clientId: COGNITO_CLIENT_ID!,
          logoutUri: APP_SIGNED_OUT_URI,
        })
      : APP_SIGNED_OUT_URI;
  const response = NextResponse.redirect(target, 303);
  for (const cookie of signedOutCookies(APP_URL)) response.cookies.set(cookie);
  // Nothing about this page is worth keeping, and nothing about it should leave in a Referer.
  response.headers.set('cache-control', 'no-store');
  response.headers.set('referrer-policy', 'no-referrer');
  return response;
}
