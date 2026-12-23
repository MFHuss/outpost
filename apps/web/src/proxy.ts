import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { refreshTokens, TokenEndpointError } from './lib/cognito';
import { contentSecurityPolicy, HSTS, privatePhotoOrigin } from './lib/csp';
import {
  cookieNames,
  expiredCookie,
  expiredSessionCookies,
  isSecureUrl,
  nextPathCookie,
  safeNextPath,
  secondsUntilExpiry,
  tokenCookies,
} from './lib/session';
import { needsSession } from './lib/session-routes';
import {
  isPrefetchRequest,
  isStaffConsolePath,
  signInAgainPath,
  staffConsoleOpen,
  staffSeenCookie,
} from './lib/staff-session';

let privateHostChecked = false;
/** Says once, in the server log, that recap photos can't load (csp.ts fails closed). */
function warnIfNoPrivatePhotoHost() {
  if (privateHostChecked) return;
  privateHostChecked = true;
  if (!privatePhotoOrigin(process.env.PRIVATE_MEDIA_ORIGIN, process.env.UPLOAD_ORIGIN)) {
    console.warn(
      'CSP: no single bucket host in PRIVATE_MEDIA_ORIGIN or UPLOAD_ORIGIN, so recap photos will not load (ADR 0050).',
    );
  }
}

/** Refresh a minute early so a token never expires mid-request. */
const REFRESH_MARGIN_SECONDS = 60;

/**
 * Every request gets the security headers. Signed-in areas also keep the token
 * fresh using the refresh token, and send people without a session back to the
 * welcome screen.
 */
export async function proxy(request: NextRequest) {
  const appUrl = process.env.APP_URL ?? '';
  warnIfNoPrivatePhotoHost();
  const csp = contentSecurityPolicy({
    nonce: randomBytes(16).toString('base64'),
    dev: process.env.NODE_ENV === 'development',
    appUrl,
    cognitoDomain: process.env.COGNITO_DOMAIN,
    mediaOrigins: process.env.MEDIA_ORIGIN,
    uploadOrigins: process.env.UPLOAD_ORIGIN,
    privateMediaOrigins: process.env.PRIVATE_MEDIA_ORIGIN,
    mapStyleUrl: process.env.NEXT_PUBLIC_MAP_STYLE_URL,
    stripe: !!process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim(),
    errorReportingDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
    appScheme: request.nextUrl.pathname === '/auth/app-sign-out',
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

  // A response that sets or clears session cookies must never be stored by a
  // shared cache, or one person's tokens could be handed to another.
  const noStore = (response: NextResponse) => {
    response.headers.set('cache-control', 'private, no-store');
    return response;
  };

  const names = cookieNames(appUrl);
  // Public pages and route handlers also keep a signed-in person's token fresh,
  // or an event link opened after an hour shows them as a visitor (or a 404 for
  // a link-only event they're going to). They never redirect. Visitors with no
  // refresh token pass straight through, and so does /auth/*, which sets and
  // clears the session itself (a refresh there could undo a sign-out).
  const path = request.nextUrl.pathname;
  const signedInArea = needsSession(path);
  // The app-link file and the share image are public and cacheable; they never
  // need a person's session, so they never refresh one. Nor does the venue's
  // answer page (ADR 0049): it answers as the link, never as whoever is signed in.
  const sessionFree =
    path.startsWith('/auth/') ||
    path.startsWith('/venue/answer/') ||
    path.startsWith('/.well-known/') ||
    /\/opengraph-image(-[^/]*)?\/?$/.test(path);
  if (!signedInArea && (!request.cookies.has(names.refreshToken) || sessionFree)) {
    return carryOn();
  }

  const apiTokenUse = process.env.API_TOKEN_USE;
  const idToken = request.cookies.get(names.idToken)?.value;
  const remaining = idToken ? secondsUntilExpiry(idToken) : 0;
  const missingAccessToken = apiTokenUse === 'access' && !request.cookies.has(names.accessToken);
  // The staff console also has an idle timeout (ADR 0054). Server actions post to
  // the page's own path, so they are covered too.
  const staffConsole = isStaffConsolePath(request.nextUrl.pathname);
  const admit = (token: string | undefined, response: () => NextResponse) => {
    if (!staffConsole) return response();
    const lastSeen = request.cookies.get(names.staffSeen)?.value;
    if (!staffConsoleOpen({ idToken: token, lastSeen })) {
      // A locked action post goes on to the action, which refuses it itself and
      // answers in a form the page can show. A redirect would crash the client.
      // It gets no renewed cookie, and the action refuses it whatever the header says.
      if (request.method === 'POST' && request.headers.has('next-action')) return response();
      // Only an allowed tab name is carried over, never the URL itself.
      const tab =
        request.nextUrl.pathname.replace(/\/$/, '') === '/admin'
          ? request.nextUrl.searchParams.get('tab')
          : null;
      const locked = NextResponse.redirect(new URL(signInAgainPath(tab), request.url), 303);
      locked.cookies.set(expiredCookie(names.staffSeen, appUrl));
      return noStore(secured(locked));
    }
    const open = response();
    // Prefetches are not use: a tab left open must still go idle.
    if (!isPrefetchRequest(request.headers)) {
      open.cookies.set(staffSeenCookie(appUrl));
      noStore(open);
    }
    return open;
  };

  if (remaining > REFRESH_MARGIN_SECONDS && !missingAccessToken) return admit(idToken, carryOn);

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
      // Kept even when the console is locked: the session itself is fine.
      const response = admit(tokens.id_token, carryOn);
      for (const cookie of fresh) response.cookies.set(cookie);
      return noStore(response);
    } catch (error) {
      // 4xx: the refresh token is expired or revoked. A 429 is Cognito asking us
      // to slow down, so it is treated like a server error: keep the session.
      refreshRefused =
        error instanceof TokenEndpointError && error.status < 500 && error.status !== 429;
    }
  }

  // Not refreshed, but the token we have still works for this request.
  if (remaining > 0 && !refreshRefused) return admit(idToken, carryOn);

  // A server action posted from a page that loaded while the session was still good. A redirect
  // here would crash the client (it gets HTML for `/`) and the person would lose what they typed.
  // Carry on as a visitor instead: the action gets a 401 from the API and shows it in the form.
  const actionPost = request.method === 'POST' && request.headers.has('next-action');
  if (!signedInArea || actionPost) {
    // Carry on as a visitor. A refused refresh token ends the session here too.
    if (!refreshRefused) return carryOn();
    const dead = expiredSessionCookies(appUrl);
    for (const cookie of dead) request.cookies.delete(cookie.name);
    const response = carryOn();
    for (const cookie of dead) response.cookies.set(cookie);
    return noStore(response);
  }

  // The session is over. Clear it, or the welcome page would send them back here.
  const response = NextResponse.redirect(new URL('/', request.url), 303);
  const dead = refreshRefused
    ? expiredSessionCookies(appUrl)
    : // Keep the refresh token: Cognito may only have been unreachable.
      [names.idToken, names.accessToken].map((name) => expiredCookie(name, appUrl));
  for (const cookie of dead) response.cookies.set(cookie);
  // Remember where they were going (the payouts page opened from the app, say), so signing in
  // brings them back there and not to Home. A prefetch is not someone going somewhere.
  const back =
    request.method === 'GET' && !isPrefetchRequest(request.headers)
      ? safeNextPath(`${path}${request.nextUrl.search}`)
      : null;
  if (back) response.cookies.set(nextPathCookie(back, appUrl));
  return noStore(secured(response));
}

export const config = {
  // Everything except build output, which is static and needs no policy.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
