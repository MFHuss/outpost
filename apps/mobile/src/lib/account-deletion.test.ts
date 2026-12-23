import { beforeEach, describe, expect, it, vi } from 'vitest';

// Deleting the account (9.8): the phone is left signed out and empty only once the account
// is known to be gone, including when the first answer was lost and a second try says so.
const steps: string[] = [];
let answer: { status: number; code?: string } | 'offline' = { status: 204 };
const revocation = { token: 'refresh-1', clientId: 'client', domain: 'https://auth.example' };

class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super('api error');
  }
}
vi.mock('./api', () => ({
  ApiRequestError,
  unwrap: (p: Promise<unknown>) => p,
  api: {
    POST: vi.fn(async (path: string) => {
      steps.push(path);
      if (answer === 'offline') throw new TypeError('Network request failed');
      if (answer.status >= 400) throw new ApiRequestError(answer.status, answer.code);
    }),
  },
}));
const signOutOffline = vi.fn(async () => void steps.push('signed out'));
vi.mock('./auth', () => ({
  sessionRevocation: () => {
    steps.push('captured');
    return revocation;
  },
  signOutOffline,
}));
vi.mock('./push', () => ({ clearNoticesOnPhone: async () => void steps.push('tray cleared') }));
vi.mock('./secure-store', () => ({
  deleteSecure: async (key: string) => void steps.push(`deleted ${key}`),
}));

const { confirmsDeletion, deleteAccount } = await import('./account-deletion');
const queryClient = {} as never;

describe('deleteAccount', () => {
  beforeEach(() => {
    steps.length = 0;
    answer = { status: 204 };
    vi.clearAllMocks();
  });

  it('signs out and clears the phone once the account is gone', async () => {
    await expect(deleteAccount(queryClient)).resolves.toEqual({ outcome: 'deleted' });
    expect(steps).toEqual([
      'captured',
      '/v1/me/delete-account',
      'signed out',
      'tray cleared',
      'deleted chatLinkNoticeSeen',
    ]);
    expect(signOutOffline).toHaveBeenCalledWith(queryClient, revocation);
  });

  it('counts account_deleted as done: the first answer was lost', async () => {
    answer = { status: 401, code: 'account_deleted' };
    await expect(deleteAccount(queryClient)).resolves.toEqual({ outcome: 'deleted' });
    expect(signOutOffline).toHaveBeenCalledWith(queryClient, revocation);
  });

  it.each([
    ['offline' as const, 'unknown'],
    [{ status: 502 }, 'unknown'],
    [{ status: 401, code: 'invalid_token' }, 'signedOut'],
    [{ status: 429, code: 'invalid_token' }, 'signedOut'],
    [{ status: 403, code: 'account_suspended' }, 'refused'],
    [{ status: 429, code: 'rate_limited' }, 'refused'],
  ])('clears nothing and never says deleted after %j', async (given, outcome) => {
    answer = given;
    await expect(deleteAccount(queryClient)).resolves.toMatchObject({ outcome });
    expect(steps).toEqual(['captured', '/v1/me/delete-account']);
  });
});

describe('confirmsDeletion', () => {
  it('takes the username in any case, with or without the @', () => {
    expect(confirmsDeletion(' @Sam_YYC ', 'sam_yyc')).toBe(true);
    expect(confirmsDeletion('sam', 'sam_yyc')).toBe(false);
  });

  it('is never confirmed by an empty field', () => {
    expect(confirmsDeletion('', '')).toBe(false);
    expect(confirmsDeletion('@', '')).toBe(false);
  });
});
