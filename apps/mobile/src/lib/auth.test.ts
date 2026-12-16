import { beforeEach, describe, expect, it, vi } from 'vitest';

// Settings' sign-out: the refresh token is revoked and the managed login ended even when
// the push unregister gets a 401, which clears the session before signOut runs.
let session: { idToken: string; refreshToken: string | null; localEmail: string | null } | null =
  null;
let owed = false;
const revokeAsync = vi.fn(async () => true);
const openAuthSessionAsync = vi.fn(async () => ({ type: 'success' }));
const unregisterThisDevice = vi.fn(async (): Promise<string> => 'ok');

vi.mock('expo-auth-session', () => ({
  revokeAsync,
  makeRedirectUri: () => 'outpost://auth/callback',
}));
vi.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(16) }));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync }));
vi.mock('./push', () => ({ unregisterThisDevice }));
vi.mock('./config', () => ({
  config: {
    apiUrl: 'https://api.outpost.example',
    cognito: { domain: 'https://auth.outpost.example', clientId: 'client' },
  },
}));
vi.mock('./session', () => ({
  currentSession: () => session,
  clearSession: vi.fn(async (_options?: { loggedOut?: boolean }) => {
    session = null;
  }),
  saveSession: vi.fn(),
  onSessionCleared: vi.fn(() => () => {}),
  fetchLocalToken: vi.fn(),
  logoutOwed: vi.fn(async () => owed),
  logoutDone: vi.fn(async () => {
    owed = false;
  }),
}));

const { signOutWithPushCheck, signInCognito } = await import('./auth');
const { clearSession } = await import('./session');
const queryClient = { clear: vi.fn() } as never;

describe('signOutWithPushCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session = { idToken: 'id', refreshToken: 'refresh-1', localEmail: null };
  });

  it('still revokes and opens /logout when the unregister gets a 401 that clears the session', async () => {
    unregisterThisDevice.mockImplementationOnce(async () => {
      session = null; // what api.ts does on a 401
      return 'refused';
    });
    await expect(signOutWithPushCheck(queryClient)).resolves.toBe('signedOut');
    expect(revokeAsync).toHaveBeenCalledWith(
      { token: 'refresh-1', clientId: 'client' },
      expect.anything(),
    );
    expect(openAuthSessionAsync).toHaveBeenCalledTimes(1);
  });

  it('stops before signing out when the unregister failed, so a retry is offered', async () => {
    unregisterThisDevice.mockResolvedValueOnce('failed');
    await expect(signOutWithPushCheck(queryClient)).resolves.toBe('pushFailed');
    expect(revokeAsync).not.toHaveBeenCalled();
    expect(session).not.toBeNull();
  });
});

describe('the managed login /logout page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    owed = false;
    session = { idToken: 'id', refreshToken: 'refresh-1', localEmail: null };
  });

  it('is marked as completed only when the page really opened', async () => {
    await signOutWithPushCheck(queryClient);
    expect(clearSession).toHaveBeenLastCalledWith({ loggedOut: true });
  });

  it.each([{ type: 'cancel' }, { type: 'dismiss' }])(
    'stays owed when the browser step ends as $type',
    async (result) => {
      openAuthSessionAsync.mockResolvedValueOnce(result);
      await signOutWithPushCheck(queryClient);
      expect(clearSession).toHaveBeenLastCalledWith({ loggedOut: false });
    },
  );

  it('stays owed when the browser step fails (offline)', async () => {
    openAuthSessionAsync.mockRejectedValueOnce(new Error('offline'));
    await signOutWithPushCheck(queryClient);
    expect(clearSession).toHaveBeenLastCalledWith({ loggedOut: false });
  });

  it('is opened before the next sign-in, which waits if it cannot be', async () => {
    owed = true;
    openAuthSessionAsync.mockResolvedValueOnce({ type: 'cancel' });
    await expect(signInCognito()).resolves.toEqual({ ok: false, reason: 'cancelled' });
    expect(owed).toBe(true);
  });

  it('is settled before the sign-in goes on', async () => {
    owed = true;
    await signInCognito(); // goes on to the (unmocked) authorization request and fails there
    expect(openAuthSessionAsync).toHaveBeenCalledTimes(1);
    expect(owed).toBe(false);
  });
});
