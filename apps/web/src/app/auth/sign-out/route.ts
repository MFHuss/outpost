import { NextResponse } from 'next/server';
import { logoutUrl } from '@/lib/cognito';
import { env } from '@/lib/env';
import { ID_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '@/lib/session';

/** POST only, so a link or image on another site can't sign someone out. */
export function POST() {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  const target =
    AUTH_MODE === 'cognito'
      ? logoutUrl({ domain: COGNITO_DOMAIN!, clientId: COGNITO_CLIENT_ID!, logoutUri: APP_URL })
      : new URL('/', APP_URL).toString();
  const response = NextResponse.redirect(target, 303);
  response.cookies.delete(ID_TOKEN_COOKIE);
  response.cookies.delete(REFRESH_TOKEN_COOKIE);
  return response;
}
