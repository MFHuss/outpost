// Push notifications (screen 1.9 and settings). Expo push tokens need an EAS
// project ID, which needs an Expo account; until one exists, registration is
// skipped and the reason logged. Email covers every message meanwhile (ADR 0010).
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { registerPushToken, unregisterPushToken } from './api';
import { config } from './config';
import { t } from '@outpost/i18n';

export type PermissionState = 'granted' | 'denied' | 'undetermined';
export type PushSetup =
  { status: 'registered' } | { status: 'denied' } | { status: 'skipped'; reason: string };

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
    return { status: 'skipped', reason: `Could not get a push token: ${String(e)}` };
  }
  const result = await registerPushToken(token, Platform.OS);
  if (result === 'unavailable') {
    return { status: 'skipped', reason: 'The API has no /v1/me/push-tokens endpoint yet.' };
  }
  if (result === 'failed') return { status: 'skipped', reason: 'The API refused the push token.' };
  await SecureStore.setItemAsync(TOKEN_KEY, token);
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

/** Before sign-out, so this phone stops getting someone else's notifications. */
export async function unregisterThisDevice(): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
  if (!token) return;
  await unregisterPushToken(token);
  await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
}

function logged(result: PushSetup): PushSetup {
  if (result.status === 'skipped') console.warn(`Push registration skipped. ${result.reason}`);
  return result;
}
