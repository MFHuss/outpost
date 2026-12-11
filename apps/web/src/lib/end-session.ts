import 'server-only';
import { cookies } from 'next/headers';
import { revokeRefreshToken } from './cognito';
import { env } from './env';
import { cookieNames, expiredSessionCookies } from './session';

/** Server actions only: revokes the refresh token, then clears the session cookies. */
export async function endSession(): Promise<void> {
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  const jar = await cookies();
  const refreshToken = jar.get(cookieNames(APP_URL).refreshToken)?.value;
  if (AUTH_MODE === 'cognito' && refreshToken) {
    await revokeRefreshToken({
      domain: COGNITO_DOMAIN!,
      clientId: COGNITO_CLIENT_ID!,
      refreshToken,
    });
  }
  for (const cookie of expiredSessionCookies(APP_URL)) jar.set(cookie);
}
