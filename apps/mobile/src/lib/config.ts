// Runtime configuration from EXPO_PUBLIC_* variables (inlined at build time)
// and the app config. Read once at startup.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { resolveApiUrl } from './api-url';
import { stripeKey } from './paid-state';

export type AuthMode = 'local' | 'cognito';

const authMode: AuthMode = process.env.EXPO_PUBLIC_AUTH_MODE === 'cognito' ? 'cognito' : 'local';

const ctx = {
  platform: Platform.OS,
  isDevice: Device.isDevice,
  devServerHostUri: __DEV__ ? Constants.expoConfig?.hostUri : null,
};

const extra = (Constants.expoConfig?.extra ?? {}) as {
  eas?: { projectId?: string };
  linkDomain?: string | null;
};

export const config = {
  apiUrl: resolveApiUrl(process.env.EXPO_PUBLIC_API_URL, ctx),
  /** Share links and hand-offs go to the public web app; a phone can't open your laptop's localhost anyway. */
  webUrl: resolveApiUrl(process.env.EXPO_PUBLIC_WEB_URL || 'http://localhost:3000', ctx),
  authMode,
  /** Where a suspended person appeals. Not chosen yet, so empty means show no address. */
  supportEmail: (process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? '').trim(),
  cognito: {
    domain: process.env.EXPO_PUBLIC_COGNITO_DOMAIN ?? '',
    clientId: process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID ?? '',
  },
  /** Stripe's publishable key (not a secret). The API does not return it, so the build supplies it. */
  stripePublishableKey: stripeKey(process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY),
  /** Set when `eas init` has created a project (EAS_PROJECT_ID at build time). */
  easProjectId: extra.eas?.projectId ?? null,
  linkDomain: extra.linkDomain ?? null,
} as const;

if (authMode === 'local' && !__DEV__) {
  // The API refuses local tokens outside APP_ENV=local; say why sign-in fails.
  console.warn(
    'EXPO_PUBLIC_AUTH_MODE=local in a release build. Sign-in will only work against a local API.',
  );
}
