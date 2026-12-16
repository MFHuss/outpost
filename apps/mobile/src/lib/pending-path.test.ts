import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => {}),
  deleteItemAsync: vi.fn(async () => {}),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-auth-session', () => ({ refreshAsync: vi.fn(), TokenError: class extends Error {} }));
vi.mock('./config', () => ({
  config: { apiUrl: 'https://api.outpost.example', cognito: { domain: '', clientId: '' } },
}));

const { setPendingPath, takePendingPath } = await import('./pending-path');
const { clearSession, saveSession } = await import('./session');

describe('pending path', () => {
  it('survives a sign-in that starts without a session, and is taken once', () => {
    setPendingPath('/e/bow-river-swim?invite=abc');
    expect(takePendingPath()).toBe('/e/bow-river-swim?invite=abc');
    expect(takePendingPath()).toBeNull();
  });

  it('is dropped when a session ends, so the next person does not get the invite', async () => {
    await saveSession({ idToken: 'x', refreshToken: null, localEmail: 'a@b.c' });
    setPendingPath('/e/bow-river-swim?invite=abc');
    await clearSession();
    expect(takePendingPath()).toBeNull();
  });

  it('refuses paths that are not app paths', () => {
    setPendingPath('//evil.example');
    expect(takePendingPath()).toBeNull();
  });
});
