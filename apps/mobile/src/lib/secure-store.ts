// Every keystore read and write in the app goes through here, with one set of options
// (mobile review MOB-13, ticket SOC-APP-22).
//
// iOS: WHEN_UNLOCKED_THIS_DEVICE_ONLY keeps the item out of encrypted backups and device
// migration, so a refresh token never follows the phone's backup to another device.
// People sign in again on a new iPhone. Android ignores the option; there the
// expo-secure-store plugin's backup rules leave its storage out of backups (see
// docs/architecture/mobile.md, "Release build checks").
//
// Checked in expo-secure-store 57.0.4's iOS source (SecureStoreModule.swift): the
// accessibility attribute is set only when an item is added, and is not part of the
// lookup query. Reads therefore find items whatever they were written with, but a write
// over an existing item only updates its value and keeps the old accessibility. So on
// iOS a changed value is deleted and added again, which moves items written before this
// change (with the library default, WHEN_UNLOCKED) to the new setting. The session is
// saved on every token refresh, so the write is careful not to lose what was there:
// it skips an unchanged value, and puts the old value back if the add fails.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export interface KeyStore {
  getItemAsync(key: string, options: SecureStore.SecureStoreOptions): Promise<string | null>;
  setItemAsync(key: string, value: string, options: SecureStore.SecureStoreOptions): Promise<void>;
  deleteItemAsync(key: string, options: SecureStore.SecureStoreOptions): Promise<void>;
}

/** The write rules above, over any store, so they can be tested without a device. */
export function createWriter(store: KeyStore, deleteFirst: boolean) {
  return async function write(key: string, value: string): Promise<void> {
    if (!deleteFirst) {
      await store.setItemAsync(key, value, STORE_OPTIONS);
      return;
    }
    const previous = await store.getItemAsync(key, STORE_OPTIONS).catch(() => null);
    if (previous === value) return;
    if (previous !== null) await store.deleteItemAsync(key, STORE_OPTIONS);
    try {
      await store.setItemAsync(key, value, STORE_OPTIONS);
    } catch (e) {
      // Keep the session the person had rather than none at all.
      if (previous !== null) await store.setItemAsync(key, previous, STORE_OPTIONS).catch(() => {});
      throw e;
    }
  };
}

export function readSecure(key: string): Promise<string | null> {
  return SecureStore.getItemAsync(key, STORE_OPTIONS);
}

export const writeSecure = createWriter(SecureStore, Platform.OS === 'ios');

export function deleteSecure(key: string): Promise<void> {
  return SecureStore.deleteItemAsync(key, STORE_OPTIONS);
}
