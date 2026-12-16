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
// over an existing item only updates its value and keeps the old accessibility. So
// `writeSecure` deletes first, which moves items written before this change (with the
// library default, WHEN_UNLOCKED) to the new setting the next time they are saved.
import * as SecureStore from 'expo-secure-store';

export const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export function readSecure(key: string): Promise<string | null> {
  return SecureStore.getItemAsync(key, STORE_OPTIONS);
}

export async function writeSecure(key: string, value: string): Promise<void> {
  await SecureStore.deleteItemAsync(key, STORE_OPTIONS).catch(() => {});
  await SecureStore.setItemAsync(key, value, STORE_OPTIONS);
}

export function deleteSecure(key: string): Promise<void> {
  return SecureStore.deleteItemAsync(key, STORE_OPTIONS);
}
