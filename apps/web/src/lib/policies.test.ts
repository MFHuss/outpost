import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const session = vi.hoisted(() => ({ on: true, later: undefined as string | undefined }));
vi.mock('./api', () => ({
  serverApi: async () => ({ GET: get }),
  hasSession: async () => session.on,
}));
const settings = vi.hoisted(() => ({
  APP_URL: 'http://localhost:3000',
  LOCAL_POLICY_TEXTS: undefined as string | undefined,
}));
vi.mock('./env', () => ({ env: () => settings }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (session.later ? { value: session.later } : undefined) }),
}));

const { policyAsks, policyRecord, policyText, signUpAsks } = await import('./policies');

const text = { version: 'v1', sections: [{ heading: 'H', paragraphs: ['P'] }] };
const terms = { document: 'terms', version: 'v1', summary: '', acceptedVersion: null };

beforeEach(() => {
  get.mockReset();
  session.on = true;
  session.later = undefined;
  settings.LOCAL_POLICY_TEXTS = JSON.stringify({ terms: [text], privacy_notice: [] });
});

it('never asks the API anything while nothing is published', async () => {
  settings.LOCAL_POLICY_TEXTS = JSON.stringify({ terms: [], privacy_notice: [] });
  expect(await policyAsks()).toBeNull();
  expect(await signUpAsks()).toEqual([]);
  expect(await policyRecord()).toBeNull();
  expect(policyText('terms')).toBeUndefined();
  expect(get).not.toHaveBeenCalled();
});

describe('policyAsks', () => {
  it('asks a member, until "Not now"', async () => {
    get.mockResolvedValue({ data: { current: [terms], history: [] } });
    expect(await policyAsks()).toEqual([terms]);
    session.later = 'terms:v1';
    expect(await policyAsks()).toEqual([]);
  });

  it('does not ask a visitor', async () => {
    session.on = false;
    expect(await policyAsks()).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('keeps nobody out when the API is down or refuses the account', async () => {
    get.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await policyAsks()).toEqual([]);
    get.mockResolvedValueOnce({ error: { code: 'account_suspended' } });
    expect(await policyAsks()).toEqual([]);
  });

  it('does not ask about a version this site has no text for', async () => {
    get.mockResolvedValue({ data: { current: [{ ...terms, version: 'v2' }], history: [] } });
    expect(await policyAsks()).toEqual([]);
  });
});
