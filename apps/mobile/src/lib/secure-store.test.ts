import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mobile review MOB-13: every keystore call is limited to this device, and a write
// replaces the item so an older item takes the new accessibility (see secure-store.ts).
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

const { deleteSecure, readSecure, writeSecure } = await import('./secure-store');
const options = { keychainAccessible: 'this-device-only' };

describe('secure store', () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it('reads, writes and deletes with this-device-only accessibility', async () => {
    await readSecure('k');
    await deleteSecure('k');
    expect(calls).toEqual([
      ['get', 'k', options],
      ['delete', 'k', options],
    ]);
  });

  it('deletes before writing, so an item saved with the old default is replaced', async () => {
    await writeSecure('k', 'v');
    expect(calls).toEqual([
      ['delete', 'k', options],
      ['set', 'k', 'v', options],
    ]);
  });
});
