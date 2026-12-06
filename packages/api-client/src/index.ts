// Typed client for the Outpost API, generated from apps/api's OpenAPI document.
// Regenerate with `pnpm --filter @outpost/api openapi` then build this package.
import createFetchClient, { type Middleware } from 'openapi-fetch';
import createQueryClient from 'openapi-react-query';
import type { components, paths } from './schema.js';

export type { components, paths };
export type Schemas = components['schemas'];
export type Me = Schemas['MeDto'];

/** Error bodies carry a stable code; clients map codes to translated copy. */
export interface ApiError {
  code: string;
  issues?: { path: string; message: string }[];
}

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the current ID token, or undefined when signed out. */
  getToken?: () => string | undefined | Promise<string | undefined>;
  fetch?: typeof globalThis.fetch;
}

export function createApiClient({ baseUrl, getToken, fetch }: ApiClientOptions) {
  const client = createFetchClient<paths>({ baseUrl, fetch });
  if (getToken) {
    const auth: Middleware = {
      async onRequest({ request }) {
        const token = await getToken();
        if (token) request.headers.set('authorization', `Bearer ${token}`);
        return request;
      },
    };
    client.use(auth);
  }
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** TanStack Query hooks: `$api.useQuery('get', '/v1/me')`. */
export function createApiHooks(client: ApiClient) {
  return createQueryClient(client);
}
