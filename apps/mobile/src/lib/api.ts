// The typed API client (generated from the API's OpenAPI document) with the
// session's ID token attached, plus small helpers for TanStack Query.
import { createApiClient, type ApiError } from '@outpost/api-client';
import { config } from './config';
import { clearSession, getValidToken, hasSession } from './session';

export const api = createApiClient({ baseUrl: config.apiUrl, getToken: getValidToken });

// A 401 with a session means the token was refused (expired, revoked, or the
// account was removed): sign out rather than retrying forever.
api.use({
  async onResponse({ response }) {
    if (response.status === 401 && hasSession()) await clearSession();
    return response;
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
  const code = errorCode(error);
  return code ? `errors.api.${code}` : 'errors.generic';
}

export type PushTokenResult = 'ok' | 'unavailable' | 'refused' | 'failed';

function pushTokenResult(status: number, method: 'POST' | 'DELETE'): PushTokenResult {
  if (status >= 200 && status < 300) return 'ok';
  // POST 404: the endpoint is not deployed. DELETE 404: the API never had the token, which is fine.
  if (status === 404) return method === 'POST' ? 'unavailable' : 'ok';
  // 401 or 403: the API takes no requests from this session (a suspended or removed
  // account). Trying again cannot help.
  if (status === 401 || status === 403) return 'refused';
  return 'failed';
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
