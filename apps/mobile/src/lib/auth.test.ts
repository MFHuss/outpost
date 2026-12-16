import { beforeEach, describe, expect, it, vi } from 'vitest';

// Settings' sign-out: the refresh token is revoked and the managed login ended even when
// the push unregister gets a 401, which clears the session before signOut runs.
let session: { idToken: string; refreshToken: string | null; localEmail: string | null } | null =
  null;
const revokeAsync = vi.fn(async () => true);
const openAuthSessionAsync = vi.fn(async () => ({ type: 'success' }));
const unregisterThisDevice = vi.fn(async (): Promise<string> => 'ok');

vi.mock('expo-auth-session', () => ({ revokeAsync }));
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
  clearSession: vi.fn(async () => {
    session = null;
  }),
  saveSession: vi.fn(),
  onSessionCleared: vi.fn(() => () => {}),
  fetchLocalToken: vi.fn(),
}));

const { signOutWithPushCheck } = await import('./auth');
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
