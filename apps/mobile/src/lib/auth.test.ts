import { beforeEach, describe, expect, it, vi } from 'vitest';

// Settings' sign-out: the refresh token is revoked and the managed login ended even when
// the push unregister gets a 401, which clears the session before signOut runs.
let session: { idToken: string; refreshToken: string | null; localEmail: string | null } | null =
  null;
let owed = false;
let webOwed = false;
const revokeAsync = vi.fn(async () => true);
const openAuthSessionAsync = vi.fn(async () => ({ type: 'success' }));
const unregisterThisDevice = vi.fn(async (): Promise<string> => 'ok');

const authRequests: { extraParams: Record<string, string> }[] = [];
let promptResult: Record<string, unknown> = { type: 'cancel' };
vi.mock('expo-auth-session', () => ({
  revokeAsync,
  makeRedirectUri: () => 'outpost://auth/callback',
  ResponseType: { Code: 'code' },
  CodeChallengeMethod: { S256: 'S256' },
  AuthRequest: class {
    codeVerifier = 'v';
    constructor(args: { extraParams: Record<string, string> }) {
      authRequests.push(args);
    }
    promptAsync = async () => promptResult;
  },
  exchangeCodeAsync: async () => ({ idToken: 'id-token', refreshToken: 'r' }),
}));
vi.mock('./oidc', async (importActual) => ({
  ...(await importActual<typeof import('./oidc')>()),
  idTokenProblem: () => null,
}));
vi.mock('expo-crypto', () => ({ getRandomBytes: () => new Uint8Array(16) }));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync }));
vi.mock('./push', () => ({ unregisterThisDevice }));
vi.mock('./config', () => ({
  config: {
    apiUrl: 'https://api.outpost.example',
    webUrl: 'https://outpost.example',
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
  webLogoutOwed: vi.fn(async () => webOwed),
  webLogoutDone: vi.fn(async () => {
    webOwed = false;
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
    webOwed = false;
    session = { idToken: 'id', refreshToken: 'refresh-1', localEmail: null };
  });

  it('is marked as completed only when the page really opened', async () => {
    await signOutWithPushCheck(queryClient);
    expect(clearSession).toHaveBeenLastCalledWith({ loggedOut: true });
  });

  it("goes through the website's sign-out page, so its session ends in the same browser (E015)", async () => {
    await signOutWithPushCheck(queryClient);
    expect(openAuthSessionAsync).toHaveBeenCalledWith(
      'https://outpost.example/auth/app-sign-out',
      'outpost://auth/signed-out',
    );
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

  describe('sign-in with a logout owed', () => {
    beforeEach(() => {
      session = null;
      authRequests.length = 0;
      promptResult = { type: 'cancel' };
    });

    // The flag on its own: clearSession() sets the website's with it, which opens a page first
    // (the E015 block below).
    it('asks who is signing in (prompt=login) and does not open /logout first', async () => {
      owed = true;
      await signInCognito();
      expect(authRequests[0]?.extraParams).toMatchObject({ prompt: 'login' });
      expect(openAuthSessionAsync).not.toHaveBeenCalled();
    });

    it('keeps the flag after a cancelled sign-in, and the person can try again at once', async () => {
      owed = true;
      await expect(signInCognito()).resolves.toEqual({ ok: false, reason: 'cancelled' });
      expect(owed).toBe(true);
      await expect(signInCognito()).resolves.toEqual({ ok: false, reason: 'cancelled' });
      expect(authRequests).toHaveLength(2);
    });

    it('clears the flag once a sign-in has succeeded', async () => {
      owed = true;
      promptResult = { type: 'success', params: { code: 'c' } };
      await expect(signInCognito()).resolves.toEqual({ ok: true });
      expect(owed).toBe(false);
    });

    it('sends the request as before when nothing is owed', async () => {
      await signInCognito();
      expect(authRequests[0]?.extraParams).not.toHaveProperty('prompt');
    });
  });

  describe("sign-in with the website's sign-out owed (E015)", () => {
    beforeEach(() => {
      session = null;
      authRequests.length = 0;
      promptResult = { type: 'cancel' };
      owed = true;
      webOwed = true;
    });

    it('ends the last session in the browser first, which settles both', async () => {
      await signInCognito();
      expect(openAuthSessionAsync).toHaveBeenCalledWith(
        'https://outpost.example/auth/app-sign-out',
        'outpost://auth/signed-out',
      );
      expect(webOwed).toBe(false);
      expect(owed).toBe(false);
      expect(authRequests[0]?.extraParams).not.toHaveProperty('prompt');
    });

    it('stays owed when that page did not finish, and still lets the person sign in', async () => {
      openAuthSessionAsync.mockResolvedValueOnce({ type: 'cancel' });
      promptResult = { type: 'success', params: { code: 'c' } };
      await expect(signInCognito()).resolves.toEqual({ ok: true });
      expect(webOwed).toBe(true);
      expect(authRequests[0]?.extraParams).toMatchObject({ prompt: 'login' });
    });
  });
});
