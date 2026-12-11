import 'server-only';
import { cookies } from 'next/headers';
import { createApiClient, type ApiError } from '@outpost/api-client';
import { env } from './env';
import { bearerToken, cookieNames, secondsUntilExpiry } from './session';

/** API client for server components and server actions, signed in as the current user. */
export async function serverApi() {
  const { API_URL, APP_URL, API_TOKEN_USE } = env();
  const token = bearerToken(await cookies(), APP_URL, API_TOKEN_USE);
  return createApiClient({
    baseUrl: API_URL,
    getToken: () => token,
    fetch: (input) => fetch(input, { cache: 'no-store' }),
  });
}

export function errorCode(error: unknown): string | undefined {
  return (error as ApiError | undefined)?.code;
}

/** The i18n key for an API error, falling back to the generic message. */
export function errorKey(error: unknown): string {
  const code = errorCode(error);
  return code ? `errors.api.${code}` : 'errors.generic';
}

/** An unexpired session cookie. The API still verifies the token on every call. */
export async function hasSession(): Promise<boolean> {
  const token = (await cookies()).get(cookieNames(env().APP_URL).idToken)?.value;
  return !!token && secondsUntilExpiry(token) > 0;
}

/** The signed-in, fully onboarded person, or null. */
export async function currentMe() {
  if (!(await hasSession())) return null;
  const api = await serverApi();
  const { data } = await api.GET('/v1/me');
  return data && data.status === 'active' && data.profile ? data : null;
}
