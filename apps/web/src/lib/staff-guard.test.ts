import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeJwt } from '../test/tokens';

vi.mock('server-only', () => ({}));
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  }),
}));

const { staffConsoleIsOpen } = await import('./staff-guard');
const now = () => Math.floor(Date.now() / 1000);
const signedIn = (secondsAgo: number) => fakeJwt(3600, { auth_time: now() - secondsAgo });

beforeEach(() => {
  jar.clear();
  vi.stubEnv('APP_URL', 'https://outpost.example');
  vi.stubEnv('API_URL', 'https://api.outpost.example');
  vi.stubEnv('AUTH_MODE', 'cognito');
  vi.stubEnv('COGNITO_DOMAIN', 'https://auth.outpost.example');
  vi.stubEnv('COGNITO_CLIENT_ID', 'c');
  vi.stubEnv('COGNITO_USER_POOL_ID', 'ca-west-1_Pool1');
});
afterEach(() => vi.unstubAllEnvs());

// The proxy locks by URL path; a staff action posted to another page only has this check.
describe('staff action guard', () => {
  it('is open right after signing in, and while the console is in use', async () => {
    jar.set('__Host-op_id', signedIn(60));
    expect(await staffConsoleIsOpen()).toBe(true);
    jar.set('__Host-op_id', signedIn(5 * 3600));
    jar.set('__Host-op_staff_seen', String(now() - 300));
    expect(await staffConsoleIsOpen()).toBe(true);
  });

  it.each([
    ['idle too long', { '__Host-op_staff_seen': String(now() - 20 * 60) }],
    ['never used since an old sign-in', {}],
    ['a garbled last-use value', { '__Host-op_staff_seen': 'x' }],
  ])('refuses when %s', async (_case, extra: Record<string, string>) => {
    jar.set('__Host-op_id', signedIn(2 * 3600));
    for (const [k, v] of Object.entries(extra)) jar.set(k, v);
    expect(await staffConsoleIsOpen()).toBe(false);
  });

  it('refuses with no session, a token without auth_time, or after 12 hours', async () => {
    expect(await staffConsoleIsOpen()).toBe(false);
    jar.set('__Host-op_id', fakeJwt(3600));
    expect(await staffConsoleIsOpen()).toBe(false);
    jar.set('__Host-op_id', signedIn(13 * 3600));
    jar.set('__Host-op_staff_seen', String(now() - 10));
    expect(await staffConsoleIsOpen()).toBe(false);
  });
});
