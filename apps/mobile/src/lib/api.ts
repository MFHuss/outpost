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

/**
 * Push token endpoints. They may not be in the OpenAPI document yet, so these
 * use fetch directly and treat 404 (endpoint not deployed) as "not available".
 */
export async function registerPushToken(token: string, platform: 'ios' | 'android') {
  return pushTokenRequest('POST', '/v1/me/push-tokens', { token, platform });
}

export async function unregisterPushToken(token: string) {
  return pushTokenRequest('DELETE', `/v1/me/push-tokens/${encodeURIComponent(token)}`);
}

async function pushTokenRequest(
  method: 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<'ok' | 'unavailable' | 'failed'> {
  const idToken = await getValidToken();
  if (!idToken) return 'failed';
  try {
    const res = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${idToken}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 404 && method === 'POST') return 'unavailable';
    // Deleting a token the API never had is fine.
    return res.ok || res.status === 404 ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}
