import { beforeEach, describe, expect, it, vi } from 'vitest';

// Sign-out stops new push registrations and waits (briefly) for one under way, so a
// registration cannot land after the unregister.
const calls: string[] = [];
const store = new Map<string, string>();
let release: (() => void) | null = null;
let marked: number | null = 1;

const dismissAllNotificationsAsync = vi.fn(async () => {});
vi.mock('expo-notifications', () => ({
  setNotificationHandler: vi.fn(),
  getPermissionsAsync: vi.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  setNotificationChannelAsync: vi.fn(),
  AndroidImportance: { DEFAULT: 3 },
  getExpoPushTokenAsync: vi.fn(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ data: 'tok-1' });
      }),
  ),
  unregisterForNotificationsAsync: vi.fn(),
  dismissAllNotificationsAsync,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('@outpost/i18n', () => ({ t: (k: string) => k }));
vi.mock('./config', () => ({ config: { easProjectId: 'project' } }));
vi.mock('./log', () => ({ logWarning: vi.fn() }));
vi.mock('./secure-store', () => ({
  readSecure: vi.fn(async (k: string) => store.get(k) ?? null),
  writeSecure: vi.fn(async (k: string, v: string) => void store.set(k, v)),
  deleteSecure: vi.fn(async (k: string) => void store.delete(k)),
}));
vi.mock('./session', () => ({
  sessionMark: () => marked,
  sessionStillCurrent: (m: number | null) => m !== null && m === marked,
}));
vi.mock('./api', () => ({
  registerPushToken: vi.fn(async () => {
    calls.push('POST');
    return 'ok';
  }),
  unregisterPushToken: vi.fn(async () => {
    calls.push('DELETE');
    return 'ok';
  }),
}));

const Notifications = await import('expo-notifications');
const {
  isRegistered,
  permissionState,
  registerIfPermitted,
  requestAndRegister,
  stopDeviceSide,
  unregisterThisDevice,
} = await import('./push');

describe('permissionState', () => {
  const answer = (status: string, canAskAgain: boolean) =>
    vi
      .mocked(Notifications.getPermissionsAsync)
      .mockResolvedValueOnce({ status, canAskAgain } as never);

  it('asks on Android 13, which says denied before anyone was asked', async () => {
    answer('denied', true);
    expect(await permissionState()).toBe('undetermined');
    answer('denied', false);
    expect(await permissionState()).toBe('denied');
    answer('granted', true);
    expect(await permissionState()).toBe('granted');
  });

  it("leads to the phone's settings after one no, though Android says it can ask again", async () => {
    await requestAndRegister();
    await stopDeviceSide(); // a sign-out does not forget it
    answer('denied', true);
    expect(await permissionState()).toBe('denied');
    answer('granted', true);
    expect(await permissionState()).toBe('granted');
  });
});

describe('sign-out and push registration', () => {
  beforeEach(() => {
    calls.length = 0;
    store.clear();
    release = null;
    marked = 1;
  });

  it('lets a registration under way land before the unregister removes it', async () => {
    const registering = registerIfPermitted();
    await vi.waitFor(() => expect(release).not.toBeNull());
    const unregistering = unregisterThisDevice(2000);
    release?.();
    await registering;
    await unregistering;
    expect(calls).toEqual(['POST', 'DELETE']);
    expect(store.has('outpost.pushToken')).toBe(false);
  });

  it('starts no new registration once sign-out has begun', async () => {
    await unregisterThisDevice(10);
    await registerIfPermitted();
    expect(calls).toEqual([]);
    marked = 2; // a new session registers again
    const registering = registerIfPermitted();
    await vi.waitFor(() => expect(release).not.toBeNull());
    release?.();
    await registering;
    expect(calls).toEqual(['POST']);
  });

  it('forgets the stored token when the session ends, so the next session registers again', async () => {
    store.set('outpost.pushToken', 'tok-from-the-last-person');
    expect(await isRegistered()).toBe(true);
    await stopDeviceSide();
    expect(await isRegistered()).toBe(false);
  });

  it('clears the notices in the tray when a session ends, for the next person', async () => {
    await stopDeviceSide();
    expect(dismissAllNotificationsAsync).toHaveBeenCalled();
  });

  it('does not hold the sign-out up when a registration never finishes (offline)', async () => {
    marked = 3; // a session that was not signed out
    void registerIfPermitted();
    await vi.waitFor(() => expect(release).not.toBeNull());
    await expect(unregisterThisDevice(20)).resolves.toBe('ok');
  });
});
