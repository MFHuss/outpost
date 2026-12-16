// Push notifications (screen 1.9 and settings). Expo push tokens need an EAS
// project ID, which needs an Expo account; until one exists, registration is
// skipped and the reason logged. Email covers every message meanwhile (ADR 0010).
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { registerPushToken, unregisterPushToken } from './api';
import { config } from './config';
import { logWarning } from './log';
import { tokenRemoved, unregisterWithRetry, type PushTokenResult } from './push-unregister';
import { deleteSecure, readSecure, writeSecure } from './secure-store';
import { t } from '@outpost/i18n';

export type PermissionState = 'granted' | 'denied' | 'undetermined';
export type PushSetup =
  | { status: 'registered' }
  | { status: 'denied' }
  | { status: 'skipped'; reason: string; error?: unknown };

const TOKEN_KEY = 'outpost.pushToken';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

async function ensureAndroidChannel() {
  // Android 13+ shows the permission prompt only once a channel exists.
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('default', {
    name: t('push.channelName'),
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

export async function permissionState(): Promise<PermissionState> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

/** Gets the Expo push token and sends it to the API. Assumes permission is granted. */
async function register(): Promise<PushSetup> {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    return { status: 'skipped', reason: 'Push is only set up for iOS and Android.' };
  }
  if (!config.easProjectId) {
    return {
      status: 'skipped',
      reason:
        'No EAS project ID (set EAS_PROJECT_ID after `eas init`), so there is no Expo push token.',
    };
  }
  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync({ projectId: config.easProjectId })).data;
  } catch (e) {
    // Expo Go on Android has no remote push since SDK 53; simulators may have none either.
    return { status: 'skipped', reason: 'Could not get a push token.', error: e };
  }
  const result = await registerPushToken(token, Platform.OS);
  if (result === 'unavailable') {
    return { status: 'skipped', reason: 'The API has no /v1/me/push-tokens endpoint yet.' };
  }
  if (result === 'failed') return { status: 'skipped', reason: 'The API refused the push token.' };
  await writeSecure(TOKEN_KEY, token);
  return { status: 'registered' };
}

/** Screen 1.9 and the settings toggle: ask, then register. */
export async function requestAndRegister(): Promise<PushSetup> {
  await ensureAndroidChannel();
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return { status: 'denied' };
  return logged(await register());
}

/** At startup when signed in: tokens can change, so re-send it if permission was given before. */
export async function registerIfPermitted(): Promise<void> {
  if ((await permissionState()) !== 'granted') return;
  await ensureAndroidChannel();
  logged(await register());
}

/**
 * Before sign-out, so this phone stops getting someone else's notifications. Tries the
 * API a few times and keeps the stored token when it cannot be removed. A suspended
 * account is refused by the API on every request, so this returns without throwing and
 * the caller carries on with the Cognito revoke and the local clear. The notifier sends
 * nothing to a non-active user, which covers the API side.
 */
export async function unregisterThisDevice(): Promise<PushTokenResult> {
  const token = await readSecure(TOKEN_KEY).catch(() => null);
  if (!token) return 'ok';
  const result = await unregisterWithRetry(() => unregisterPushToken(token), {
    attempts: 3,
    delayMs: 500,
  });
  if (tokenRemoved(result)) await deleteSecure(TOKEN_KEY).catch(() => {});
  return result;
}

/**
 * Runs on every session end (sign-out, a refused token, a failed refresh). Asks the
 * push service to drop this device's registration, so that when the API still holds
 * the token the next send gets DeviceNotRegistered and the worker deletes the row.
 * Whether Expo reports it that way is UNVERIFIED. The next sign-in registers again.
 */
export async function stopDeviceSide(): Promise<void> {
  try {
    await Notifications.unregisterForNotificationsAsync();
  } catch (e) {
    logWarning('Could not stop push on this device', e);
  }
}

function logged(result: PushSetup): PushSetup {
  if (result.status === 'skipped')
    logWarning(`Push registration skipped. ${result.reason}`, result.error);
  return result;
}
