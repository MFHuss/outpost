import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// session.ts talks to the keystore and Cognito; both are replaced here so the
// test runs under Node. Mobile review MOB-1 (docs/security/mobile-review-2026-12.md).
const store = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (k: string) => store.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => void store.set(k, v)),
  deleteItemAsync: vi.fn(async (k: string) => void store.delete(k)),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
// Shaped like expo-auth-session's TokenError: a CodedError whose code is the OAuth error.
class TokenError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
const refreshAsync = vi.fn(
  async (): Promise<{ idToken?: string; accessToken?: string; refreshToken?: string }> => {
    throw new TokenError('invalid_grant');
  },
);
vi.mock('expo-auth-session', () => ({ refreshAsync, TokenError }));
vi.mock('./config', () => ({
  config: {
    apiUrl: 'https://api.outpost.example',
    cognito: { domain: 'https://auth.outpost.example', clientId: 'client' },
  },
}));

const {
  clearSession,
  currentSession,
  getValidToken,
  logoutDone,
  logoutOwed,
  onSessionCleared,
  RefreshUnavailable,
  restoreSession,
  saveSession,
  sessionMark,
  sessionStillCurrent,
  startPath,
  webLogoutOwed,
} = await import('./session');
const { lastRequestReached, UnreachableError } = await import('./fetch-timeout');

function jwt(expSecondsFromNow: number): string {
  const payload = { exp: Math.floor(Date.now() / 1000) + expSecondsFromNow };
  const b64 = btoa(JSON.stringify(payload)).replace(/=+$/, '');
  return `e30.${b64}.sig`;
}

describe('session cleared listeners', () => {
  beforeEach(async () => {
    store.clear();
    await clearSession();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('runs on clearSession and wipes the stored tokens', async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    expect(store.get('outpost.idToken')).toBeTruthy();
    const cleared = vi.fn();
    const off = onSessionCleared(cleared);
    await clearSession();
    off();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(store.has('outpost.idToken')).toBe(false);
    expect(store.has('outpost.refreshToken')).toBe(false);
    expect(currentSession()).toBeNull();
  });

  it('says the account is gone once, though several requests hear it', async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    const told: boolean[] = [];
    const off = onSessionCleared((end) => void told.push(end.accountDeleted));
    await Promise.all([
      clearSession({ accountDeleted: true }),
      clearSession({ accountDeleted: true }),
    ]);
    off();
    expect(told).toEqual([true, false]);
  });

  it('runs when a refresh fails and the token has expired (not only on sign-out)', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'r', localEmail: null });
    const cleared = vi.fn();
    const off = onSessionCleared(cleared);
    await expect(getValidToken()).resolves.toBeUndefined();
    off();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(currentSession()).toBeNull();
  });

  it('keeps the session when the refresh cannot reach Cognito (offline) and the token has expired', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'r', localEmail: null });
    const cleared = vi.fn();
    const off = onSessionCleared(cleared);
    refreshAsync.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(getValidToken()).rejects.toBeInstanceOf(UnreachableError);
    off();
    expect(cleared).not.toHaveBeenCalled();
    expect(currentSession()?.refreshToken).toBe('r');
    expect(store.get('outpost.refreshToken')).toBe('r');
  });

  it('keeps the session on a transient OAuth error such as temporarily_unavailable', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'r', localEmail: null });
    refreshAsync.mockRejectedValueOnce(new TokenError('temporarily_unavailable'));
    await expect(getValidToken()).rejects.toBeInstanceOf(RefreshUnavailable);
    expect(currentSession()).not.toBeNull();
  });

  it('blames the connection only when the refresh got no answer', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'r', localEmail: null });
    refreshAsync.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(getValidToken()).rejects.toBeInstanceOf(UnreachableError);
    expect(lastRequestReached()).toBe(false);
    refreshAsync.mockRejectedValueOnce(new SyntaxError('Unexpected token <')); // a 5xx page
    await expect(getValidToken()).rejects.toBeInstanceOf(RefreshUnavailable);
    expect(lastRequestReached()).toBe(true);
  });

  it('stops running once unsubscribed, and a throwing listener does not stop the clear', async () => {
    const cleared = vi.fn();
    onSessionCleared(cleared)();
    const off = onSessionCleared(() => {
      throw new Error('boom');
    });
    await saveSession({ idToken: jwt(3600), refreshToken: null, localEmail: null });
    await expect(clearSession()).resolves.toBeUndefined();
    off();
    expect(cleared).not.toHaveBeenCalled();
    expect(currentSession()).toBeNull();
  });
});

describe('startPath', () => {
  it('is Home only for a sign-in, not for a session restored at start-up', () => {
    expect(startPath('signedOut', 'signedIn')).toBe('/');
    expect(startPath('loading', 'signedIn')).toBeNull();
    expect(startPath('signedIn', 'signedIn')).toBeNull();
  });

  it('is Welcome when the session was refused, not when the person or the app ended it', async () => {
    const session = { idToken: jwt(-60), refreshToken: 'r', localEmail: null };
    await saveSession(session);
    await getValidToken(); // refused by Cognito
    expect(startPath('signedIn', 'signedOut')).toBe('/welcome');
    await saveSession(session);
    await clearSession();
    expect(startPath('signedIn', 'signedOut')).toBeNull();
  });
});

describe('restoreSession', () => {
  beforeEach(async () => {
    store.clear();
    await clearSession();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('stays signed in with only a refresh token stored, and renews the ID token', async () => {
    store.set('outpost.refreshToken', 'r');
    await restoreSession();
    expect(currentSession()).not.toBeNull();
    const fresh = jwt(3600);
    refreshAsync.mockResolvedValueOnce({ idToken: fresh });
    await expect(getValidToken()).resolves.toBe(fresh);
    expect(store.get('outpost.idToken')).toBe(fresh);
  });

  it('keeps the refresh token while offline, and signs out once the refresh is refused', async () => {
    store.set('outpost.refreshToken', 'r');
    await restoreSession();
    refreshAsync.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(getValidToken()).rejects.toBeInstanceOf(UnreachableError);
    expect(store.get('outpost.refreshToken')).toBe('r');
    await expect(getValidToken()).resolves.toBeUndefined();
    expect(currentSession()).toBeNull();
    expect(store.has('outpost.idToken')).toBe(false);
    expect(store.has('outpost.refreshToken')).toBe(false);
  });

  it('is signed out when nothing is stored', async () => {
    await restoreSession();
    expect(currentSession()).toBeNull();
  });
});

describe('refresh answers and session marks', () => {
  beforeEach(async () => {
    store.clear();
    await clearSession();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('ends an expired session when the answer is a token answer with no ID token, instead of retrying for good', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'r', localEmail: null });
    refreshAsync.mockResolvedValueOnce({ accessToken: 'a' });
    await expect(getValidToken()).resolves.toBeUndefined();
    expect(currentSession()).toBeNull();
  });

  it('keeps the session when an expired token gets an answer that is no token answer (a 5xx or 429 body)', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'r', localEmail: null });
    refreshAsync.mockResolvedValueOnce({});
    await expect(getValidToken()).rejects.toBeInstanceOf(RefreshUnavailable);
    expect(currentSession()).not.toBeNull();
  });

  it('tells work that began under a session once that session has ended', async () => {
    expect(sessionStillCurrent(sessionMark())).toBe(false);
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    const mark = sessionMark();
    expect(sessionStillCurrent(mark)).toBe(true);
    await saveSession({ idToken: jwt(3600), refreshToken: 'r2', localEmail: null });
    expect(sessionStillCurrent(mark)).toBe(true);
    await clearSession();
    await saveSession({ idToken: jwt(3600), refreshToken: 'x', localEmail: null });
    expect(sessionStillCurrent(mark)).toBe(false);
  });

  it('does not sign the old account back in when a refresh outlasts the sign-out', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'old', localEmail: null });
    let answer: (v: { idToken: string; refreshToken: string }) => void = () => {};
    refreshAsync.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const pending = getValidToken();
    await clearSession();
    answer({ idToken: jwt(3600), refreshToken: 'old2' });
    await expect(pending).resolves.toBeUndefined();
    expect(currentSession()).toBeNull();
    expect(store.has('outpost.idToken')).toBe(false);
    expect(store.has('outpost.refreshToken')).toBe(false);
  });

  it('does not touch the next person who signed in while the old refresh was running', async () => {
    await saveSession({ idToken: jwt(-60), refreshToken: 'old', localEmail: null });
    let fail: (e: unknown) => void = () => {};
    refreshAsync.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    const pending = getValidToken();
    await clearSession();
    const next = jwt(3600);
    await saveSession({ idToken: next, refreshToken: 'new', localEmail: null });
    fail(new TokenError('invalid_grant'));
    await expect(pending).resolves.toBeUndefined();
    expect(currentSession()?.refreshToken).toBe('new');
    expect(store.get('outpost.idToken')).toBe(next);
  });
});

describe('a refresh that stalls', () => {
  type Answer = { idToken: string; refreshToken?: string };
  const old = { idToken: jwt(-60), refreshToken: 'r', localEmail: null };
  const answers: ((a: Answer) => void)[] = [];
  const stall = () =>
    refreshAsync.mockImplementationOnce(() => new Promise((resolve) => answers.push(resolve)));
  const gaveUp = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(UnreachableError);

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    refreshAsync.mockClear();
    answers.length = 0;
    await saveSession(old);
    stall();
  });
  afterEach(async () => {
    await clearSession();
    vi.useRealTimers();
  });

  it('lets two callers share one refresh and give up, and still stores the late answer', async () => {
    const both = Promise.all([gaveUp(getValidToken()), gaveUp(getValidToken())]);
    await vi.advanceTimersByTimeAsync(20_000);
    await both;
    expect(currentSession()).toEqual(old);

    const fresh = jwt(3600);
    const joins = getValidToken();
    answers[0]!({ idToken: fresh, refreshToken: 'r2' });
    await expect(joins).resolves.toBe(fresh);
    expect(refreshAsync).toHaveBeenCalledTimes(1);
    expect(store.get('outpost.refreshToken')).toBe('r2');
    await expect(getValidToken()).resolves.toBe(fresh);
  });

  it('ignores a late answer after a sign-out, and after another account signed in', async () => {
    const waiting = gaveUp(getValidToken());
    await vi.advanceTimersByTimeAsync(20_000);
    await waiting;
    await clearSession();
    answers[0]!({ idToken: jwt(3600), refreshToken: 'r2' });
    await vi.advanceTimersByTimeAsync(0);
    expect(currentSession()).toBeNull();
    expect(store.has('outpost.refreshToken')).toBe(false);

    await saveSession(old);
    stall();
    const again = gaveUp(getValidToken());
    await vi.advanceTimersByTimeAsync(20_000);
    await again;
    await clearSession();
    const other = { idToken: jwt(3600), refreshToken: 'other', localEmail: null };
    await saveSession(other);
    answers[1]!({ idToken: jwt(7200), refreshToken: 'r3' });
    await vi.advanceTimersByTimeAsync(0);
    expect(currentSession()).toEqual(other);
    expect(store.get('outpost.refreshToken')).toBe('other');
  });

  it('starts a new refresh after a minute, whose token a late answer cannot overwrite', async () => {
    const waiting = gaveUp(getValidToken());
    await vi.advanceTimersByTimeAsync(59_000);
    await waiting;
    const joins = getValidToken();
    expect(refreshAsync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    const fresh = jwt(3600);
    refreshAsync.mockResolvedValueOnce({ idToken: fresh, refreshToken: 'new' });
    await expect(getValidToken()).resolves.toBe(fresh);
    expect(refreshAsync).toHaveBeenCalledTimes(2);

    answers[0]!({ idToken: jwt(1800), refreshToken: 'late' });
    await vi.advanceTimersByTimeAsync(0);
    expect(currentSession()).toEqual({ ...old, idToken: fresh, refreshToken: 'new' });
    expect(store.get('outpost.refreshToken')).toBe('new');
    await expect(joins).resolves.toBe(fresh);
  });

  it('keeps the token a late answer brought when the newer refresh is then refused', async () => {
    const waiting = gaveUp(getValidToken());
    await vi.advanceTimersByTimeAsync(60_000);
    await waiting;
    let refuse = (_: unknown) => {};
    refreshAsync.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    const second = getValidToken();
    const fresh = jwt(3600);
    answers[0]!({ idToken: fresh, refreshToken: 'r2' });
    await vi.advanceTimersByTimeAsync(0);
    refuse(new TokenError('invalid_grant'));
    await expect(second).resolves.toBe(fresh);
    expect(currentSession()?.refreshToken).toBe('r2');
  });
});

describe('logout owed to the managed login', () => {
  beforeEach(async () => {
    store.clear();
    await clearSession({ loggedOut: true });
  });

  it('is owed after a Cognito session ends any way but a completed /logout, and survives a restart', async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    await clearSession();
    expect(await logoutOwed()).toBe(true);
    expect(store.get('outpost.logoutOwed')).toBe('1');
    // The website's session in the in-app browser too (E015).
    expect(await webLogoutOwed()).toBe(true);
  });

  it('writes both debts before the tokens go, so a kill in between loses neither', async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    const SecureStore = await import('expo-secure-store');
    vi.mocked(SecureStore.setItemAsync).mockClear();
    vi.mocked(SecureStore.deleteItemAsync).mockClear();
    await clearSession();
    const sets = vi.mocked(SecureStore.setItemAsync);
    const deletes = vi.mocked(SecureStore.deleteItemAsync);
    expect(sets.mock.calls.map(([k]) => k).sort()).toEqual([
      'outpost.logoutOwed',
      'outpost.webLogoutOwed',
    ]);
    const lastSet = Math.max(...sets.mock.invocationCallOrder);
    const firstDelete = Math.min(...deletes.mock.invocationCallOrder);
    expect(lastSet).toBeLessThan(firstDelete);
  });

  it('is cleared once /logout really opened', async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    await clearSession();
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    await clearSession({ loggedOut: true });
    expect(await logoutOwed()).toBe(false);
    expect(await webLogoutOwed()).toBe(false);
  });

  it("keeps the website's sign-out owed after a sign-in settles the managed login's (E015)", async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: 'r', localEmail: null });
    await clearSession();
    await logoutDone();
    expect(await webLogoutOwed()).toBe(true);
  });

  it('is not owed for a local-mode session, or when nobody was signed in', async () => {
    await saveSession({ idToken: jwt(3600), refreshToken: null, localEmail: 'a@b.c' });
    await clearSession();
    await clearSession();
    expect(await logoutOwed()).toBe(false);
  });
});
