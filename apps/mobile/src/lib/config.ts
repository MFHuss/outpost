// Runtime configuration from EXPO_PUBLIC_* variables (inlined at build time)
// and the app config. Read once at startup.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { resolveApiUrl } from './api-url';
import { stripeKey } from './paid-state';
import { releaseConfigProblem } from './release-config';

export type AuthMode = 'local' | 'cognito';

const authMode: AuthMode = process.env.EXPO_PUBLIC_AUTH_MODE === 'cognito' ? 'cognito' : 'local';

/**
 * Outside development the build must use Cognito and https (mobile review MOB-5). When it
 * doesn't, the root layout shows a "this build is not set up" screen instead of the app,
 * so nothing below is used to sign in or to call the API.
 */
const problem = releaseConfigProblem({
  isDev: __DEV__,
  authMode: process.env.EXPO_PUBLIC_AUTH_MODE,
  apiUrl: process.env.EXPO_PUBLIC_API_URL,
  webUrl: process.env.EXPO_PUBLIC_WEB_URL,
  cognitoDomain: process.env.EXPO_PUBLIC_COGNITO_DOMAIN,
  cognitoClientId: process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID,
});

const ctx = {
  platform: Platform.OS,
  isDevice: Device.isDevice,
  devServerHostUri: __DEV__ ? Constants.expoConfig?.hostUri : null,
};

const extra = (Constants.expoConfig?.extra ?? {}) as {
  eas?: { projectId?: string };
  linkDomain?: string | null;
};

/** A malformed URL stops a development build loudly; a release build shows the problem screen. */
function url(raw: string | undefined): string {
  try {
    return resolveApiUrl(raw, ctx);
  } catch (e) {
    if (__DEV__) throw e;
    return '';
  }
}

export const config = {
  apiUrl: url(process.env.EXPO_PUBLIC_API_URL),
  /** Share links and hand-offs go to the public web app; a phone can't open your laptop's localhost anyway. */
  webUrl: url(process.env.EXPO_PUBLIC_WEB_URL || 'http://localhost:3000'),
  authMode,
  /** Why this release build refuses to run, or null (always null in development). */
  problem,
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
