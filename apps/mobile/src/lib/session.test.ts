import { beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('expo-auth-session', () => ({
  refreshAsync: vi.fn(async () => {
    throw new Error('invalid_grant');
  }),
}));
vi.mock('./config', () => ({
  config: {
    apiUrl: 'https://api.outpost.example',
    cognito: { domain: 'https://auth.outpost.example', clientId: 'client' },
  },
}));

const { clearSession, currentSession, getValidToken, onSessionCleared, saveSession } =
  await import('./session');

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
    expect(store.size).toBeGreaterThan(0);
    const cleared = vi.fn();
    const off = onSessionCleared(cleared);
    await clearSession();
    off();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);
    expect(currentSession()).toBeNull();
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
