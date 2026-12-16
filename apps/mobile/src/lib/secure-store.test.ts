import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mobile review MOB-13: every keystore call is limited to this device, and on iOS a
// changed value is deleted and added again so an older item takes the new accessibility,
// without losing the stored value when the add fails (see secure-store.ts).
const calls: unknown[][] = [];
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device-only',
  getItemAsync: vi.fn(async (...args: unknown[]) => {
    calls.push(['get', ...args]);
    return null;
  }),
  setItemAsync: vi.fn(async (...args: unknown[]) => void calls.push(['set', ...args])),
  deleteItemAsync: vi.fn(async (...args: unknown[]) => void calls.push(['delete', ...args])),
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const { createWriter, deleteSecure, readSecure, STORE_OPTIONS } = await import('./secure-store');
const options = { keychainAccessible: 'this-device-only' };

/** An in-memory store whose next add can be made to fail. */
function fakeStore(initial: Record<string, string>) {
  const items = new Map(Object.entries(initial));
  const log: string[] = [];
  let failNextSet = false;
  return {
    items,
    log,
    failNextSet: () => void (failNextSet = true),
    store: {
      getItemAsync: async (k: string) => items.get(k) ?? null,
      setItemAsync: async (k: string, v: string) => {
        log.push(`set ${k}=${v}`);
        if (failNextSet) {
          failNextSet = false;
          throw new Error('errSecInteractionNotAllowed');
        }
        items.set(k, v);
      },
      deleteItemAsync: async (k: string) => {
        log.push(`delete ${k}`);
        items.delete(k);
      },
    },
  };
}

describe('secure store', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('reads and deletes with this-device-only accessibility', async () => {
    expect(STORE_OPTIONS).toEqual(options);
    await readSecure('k');
    await deleteSecure('k');
    expect(calls).toEqual([
      ['get', 'k', options],
      ['delete', 'k', options],
    ]);
  });

  it('on iOS, replaces a changed value so it takes the new accessibility', async () => {
    const s = fakeStore({ k: 'old' });
    await createWriter(s.store, true)('k', 'new');
    expect(s.log).toEqual(['delete k', 'set k=new']);
    expect(s.items.get('k')).toBe('new');
  });

  it('skips the write when the value is unchanged', async () => {
    const s = fakeStore({ k: 'same' });
    await createWriter(s.store, true)('k', 'same');
    expect(s.log).toEqual([]);
  });

  it('puts the old value back when the add fails after the delete', async () => {
    const s = fakeStore({ refresh: 'r1' });
    s.failNextSet();
    await expect(createWriter(s.store, true)('refresh', 'r2')).rejects.toThrow();
    expect(s.items.get('refresh')).toBe('r1');
  });

  it('writes in place on Android, which ignores the option', async () => {
    const s = fakeStore({ k: 'old' });
    await createWriter(s.store, false)('k', 'new');
    expect(s.log).toEqual(['set k=new']);
  });
});
