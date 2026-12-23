import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('@/lib/api', () => ({
  serverApi: async () => ({ POST: post }),
  errorCode: (e: { code?: string } | undefined) => e?.code,
  errorKey: (e: { code?: string } | undefined) => `errors.api.${e?.code}`,
}));
vi.mock('@/lib/env', () => ({ env: () => ({ APP_URL: 'https://outpost.example' }) }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ refresh }));
const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ redirect }));
const setCookie = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({ cookies: async () => ({ set: setCookie }) }));

const { acceptPolicies, putOffPolicies } = await import('./policy-actions');
const { submitDateOfBirth } = await import('../onboarding/actions');

function form(entries: [string, string][]) {
  const data = new FormData();
  for (const [k, v] of entries) data.append(k, v);
  return data;
}
const both = form([
  ['policy', 'terms:2027-01-15'],
  ['policy', 'privacy_notice:2027-02-01'],
  ['path', '/e/pickup-soccer?invite=abc'],
]);
const accept = [
  { document: 'terms', version: '2027-01-15' },
  { document: 'privacy_notice', version: '2027-02-01' },
];

beforeEach(() => {
  for (const mock of [post, refresh, redirect, setCookie]) mock.mockReset();
});

describe('acceptPolicies', () => {
  it('sends exactly the versions that were shown', async () => {
    post.mockResolvedValue({ data: {}, response: { status: 200 } });
    expect(await acceptPolicies({}, both)).toEqual({});
    expect(post).toHaveBeenCalledWith('/v1/me/policies', { body: { accept } });
    expect(refresh).toHaveBeenCalled();
  });

  it('says so when nothing was recorded', async () => {
    post.mockRejectedValue(new TypeError('fetch failed'));
    expect(await acceptPolicies({}, both)).toEqual({ error: 'errors.generic' });
    expect(refresh).not.toHaveBeenCalled();
    expect(await acceptPolicies({}, form([]))).toEqual({ error: 'errors.generic' });
  });

  it('shows the newer version when one was published meanwhile', async () => {
    post.mockResolvedValue({ error: { code: 'policy_changed' }, response: { status: 409 } });
    expect(await acceptPolicies({}, both)).toEqual({ error: 'errors.api.policy_changed' });
    expect(refresh).toHaveBeenCalled();
  });

  it('brings a signed-out person back to the same page, invite included', async () => {
    post.mockResolvedValue({ error: { code: 'unauthenticated' }, response: { status: 401 } });
    await acceptPolicies({}, both);
    expect(redirect).toHaveBeenCalledWith('/auth/sign-in');
    expect(setCookie.mock.calls[0]![0].value).toBe('/e/pickup-soccer?invite=abc');
  });

  it('sends a suspended account to its own page', async () => {
    post.mockResolvedValue({ error: { code: 'account_suspended' }, response: { status: 403 } });
    await acceptPolicies({}, both);
    expect(redirect).toHaveBeenCalledWith('/suspended');
  });
});

it('"Not now" only remembers the versions, and records nothing', async () => {
  await putOffPolicies(both);
  expect(post).not.toHaveBeenCalled();
  expect(setCookie.mock.calls[0]![0]).toMatchObject({
    name: '__Host-op_policy_later',
    value: 'terms:2027-01-15,privacy_notice:2027-02-01',
    httpOnly: true,
  });
});

describe('the date of birth step', () => {
  const dob: [string, string] = ['dateOfBirth', '1990-06-15'];
  const policy: [string, string] = ['policy', 'terms:2027-01-15'];

  it('asks for the box and sends nothing while it is not ticked', async () => {
    expect(await submitDateOfBirth({}, form([dob, policy]))).toEqual({
      fieldErrors: { agree: 'policies.required' },
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('sends the versions with the date once ticked, and only the date while none is published', async () => {
    post.mockResolvedValue({ data: { status: 'active' } });
    await submitDateOfBirth({}, form([dob, policy, ['agree', 'on']]));
    expect(post.mock.calls[0]![1].body).toEqual({
      dateOfBirth: '1990-06-15',
      acceptedPolicies: [{ document: 'terms', version: '2027-01-15' }],
    });
    await submitDateOfBirth({}, form([dob]));
    expect(post.mock.calls[1]![1].body).toEqual({ dateOfBirth: '1990-06-15' });
  });

  it('shows the newer version when one was published meanwhile', async () => {
    post.mockResolvedValue({ error: { code: 'policy_changed' } });
    expect(await submitDateOfBirth({}, form([dob]))).toEqual({
      error: 'errors.api.policy_changed',
    });
    expect(refresh).toHaveBeenCalled();
  });
});
