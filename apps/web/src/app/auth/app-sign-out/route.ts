import { NextResponse, type NextRequest } from 'next/server';
import { logoutUrl, revokeRefreshToken } from '@/lib/cognito';
import { t } from '@outpost/i18n';
import { env } from '@/lib/env';
import { rejectCrossOrigin } from '@/lib/route-guard';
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
 * Sec-Fetch-Site, gets a page with one Sign out button (a same-site POST) and nothing changed
 * until it is pressed. A browser's prerender of the address bar (a `Sec-Purpose` header) gets
 * that button page too, so a guess at what someone will open never signs them out.
 *
 * Trade-off: `none` also covers a link opened from an email or chat app, so someone can send a
 * link that signs the person out. That is a nuisance, not a break-in: it signs nobody in, but it
 * does end this site's session in that browser, revoke the refresh token and end Cognito's
 * sign-in session, and the way back is fixed (the app's own address). UNVERIFIED on a device: that Custom Tabs and iOS's sign-in browser
 * send `none` for a page the app opens.
 */
export async function GET(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') !== 'none' || request.headers.has('sec-purpose')) {
    return confirmPage();
  }
  return signOut(request);
}

/** The confirm page's button: from this site only, like the site's own sign-out. */
export async function POST(request: NextRequest) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;
  return signOut(request);
}

/**
 * Anything but a direct open (a link from another site, or a browser that sends no
 * Sec-Fetch-Site, as on plain-http development addresses) gets one button that posts back
 * here. Nothing changes until it is pressed.
 */
function confirmPage() {
  const label = t('home.signOut');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${label}</title></head><body><form method="post" action="/auth/app-sign-out"><button type="submit">${label}</button></form></body></html>`;
  return new NextResponse(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}

async function signOut(request: NextRequest) {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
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
