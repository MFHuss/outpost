// The typed API client (generated from the API's OpenAPI document) with the
// session's ID token attached, plus small helpers for TanStack Query.
import { createApiClient, type ApiError } from '@outpost/api-client';
import { config } from './config';
import { RequestTimeoutError, UnreachableError, withTimeout } from './fetch-timeout';
import { pushTokenResult, type PushTokenResult } from './push-unregister';
import { clearSession, getValidToken, hasSession } from './session';
import { sessionRefused } from './session-refused';

// Every request gets a deadline (fetch-timeout.ts); the default fetch is looked up per call.
export const api = createApiClient({
  baseUrl: config.apiUrl,
  getToken: getValidToken,
  fetch: withTimeout((input, init) => globalThis.fetch(input, init)),
});

// A refused token (a 401, or a 429 with code invalid_token) with a session means it
// expired, was revoked, or the account was removed: sign out rather than retrying forever.
api.use({
  async onResponse({ response }) {
    // Returns nothing, which means "unchanged": openapi-fetch refuses a returned response that
    // is not a global Response, and Expo's fetch (SDK 57, iOS and Android) has its own class.
    if (!hasSession() || (response.status !== 401 && response.status !== 429)) return;
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => undefined);
    if (sessionRefused(response.status, body)) {
      // Any request can be the first to hear that the account is gone, when the answer to
      // the deletion itself was lost.
      await clearSession({
        refused: true,
        accountDeleted: (body as { code?: string } | undefined)?.code === 'account_deleted',
      });
    }
  },
});

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(code ? `API error ${status}: ${code}` : `API error ${status}`);
  }
}

/** Resolves to the response body, or throws ApiRequestError with the API's error code. */
export async function unwrap<R extends { data?: unknown; error?: unknown; response: Response }>(
  request: Promise<R>,
): Promise<Exclude<R['data'], undefined>> {
  const { data, error, response } = await request;
  if (!response.ok)
    throw new ApiRequestError(response.status, (error as ApiError | undefined)?.code);
  return data as Exclude<R['data'], undefined>;
}

export function errorCode(error: unknown): string | undefined {
  return error instanceof ApiRequestError ? error.code : undefined;
}

/** The i18n key for an error, for tDynamic(). */
export function errorKey(error: unknown): string {
  // No answer in time: a change may still have gone through, so never say it failed.
  if (error instanceof RequestTimeoutError) return 'errors.timeout';
  if (error instanceof UnreachableError) return 'errors.unreachable';
  const code = errorCode(error);
  return code ? `errors.api.${code}` : 'errors.generic';
}

export async function registerPushToken(
  token: string,
  platform: 'ios' | 'android',
): Promise<PushTokenResult> {
  try {
    const { response } = await api.POST('/v1/me/push-tokens', { body: { token, platform } });
    return pushTokenResult(response.status, 'POST');
  } catch {
    return 'failed';
  }
}

export async function unregisterPushToken(token: string): Promise<PushTokenResult> {
  try {
    const { response } = await api.DELETE('/v1/me/push-tokens/{token}', {
      params: { path: { token } },
    });
    return pushTokenResult(response.status, 'DELETE');
  } catch {
    return 'failed';
  }
}
