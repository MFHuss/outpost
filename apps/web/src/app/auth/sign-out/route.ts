import { NextResponse, type NextRequest } from 'next/server';
import { logoutUrl, revokeRefreshToken } from '@/lib/cognito';
import { env } from '@/lib/env';
import { rejectCrossOrigin } from '@/lib/route-guard';
import { cookieNames, expiredSessionCookies } from '@/lib/session';

/** POST from this site only, so a link or form elsewhere can't sign someone out. */
export async function POST(request: NextRequest) {
  const refused = rejectCrossOrigin(request);
  if (refused) return refused;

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
      ? logoutUrl({ domain: COGNITO_DOMAIN!, clientId: COGNITO_CLIENT_ID!, logoutUri: APP_URL })
      : new URL('/', APP_URL).toString();
  const response = NextResponse.redirect(target, 303);
  for (const cookie of expiredSessionCookies(APP_URL)) response.cookies.set(cookie);
  return response;
}
