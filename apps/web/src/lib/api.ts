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

/**
 * Who is looking at a public page: a visitor, someone signed in who stopped partway through
 * onboarding (no date of birth or no profile yet), or a member. The API treats the middle one
 * as a visitor on public reads and refuses them anything else with `onboarding_required`, so the
 * page sends them to finish setting up instead of offering what will fail.
 */
export async function viewerKind(): Promise<'visitor' | 'settingUp' | 'member'> {
  if (!(await hasSession())) return 'visitor';
  const api = await serverApi();
  const { data } = await api.GET('/v1/me');
  // Any other failure leaves the page as it was: the API still checks every action.
  return data && (data.status === 'pending_onboarding' || !data.profile) ? 'settingUp' : 'member';
}

/** The signed-in, fully onboarded person, or null. */
export async function currentMe() {
  if (!(await hasSession())) return null;
  const api = await serverApi();
  const { data } = await api.GET('/v1/me');
  return data && data.status === 'active' && data.profile ? data : null;
}
