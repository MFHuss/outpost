// Expo app config. Values that depend on accounts that don't exist yet (EAS
// project, store bundle IDs, the public web domain) come from the environment,
// so nothing here has to change when they arrive. See docs/architecture/mobile.md.
import type { ConfigContext, ExpoConfig } from 'expo/config';

// Native splash and icon colours can't read the tokens at config time; theme.test.ts
// checks these match role.canvas and role.brand.
const CANVAS = '#e7d7bd';
const BRAND = '#b83a2a';

/** Placeholder until the store listings exist. A bundle ID can't change after the first store upload. */
const BUNDLE_ID = process.env.APP_BUNDLE_ID || 'app.outpost.mobile';
/** The public web domain for universal links and App Links, e.g. `outpost.example`. Unset means none. */
const LINK_DOMAIN = process.env.APP_LINK_DOMAIN || '';
/** Set once `eas init` has created the project. Needed for Expo push tokens. */
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID || '';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Outpost',
  slug: 'outpost',
  scheme: 'outpost',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  backgroundColor: CANVAS,
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    ...(LINK_DOMAIN && { associatedDomains: [`applinks:${LINK_DOMAIN}`] }),
  },
  android: {
    package: BUNDLE_ID,
    adaptiveIcon: { backgroundColor: CANVAS },
    ...(LINK_DOMAIN && {
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [{ scheme: 'https', host: LINK_DOMAIN, pathPrefix: '/e/' }],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
    }),
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    'expo-web-browser',
    // Card entry (CardField and 3-D Secure). No Apple Pay or Google Pay, so the merchant ID is empty
    // and adds no entitlement. Expo lists the module as included in Expo Go; this app is only
    // expected to take cards in a development build (UNVERIFIED either way).
    ['@stripe/stripe-react-native', { merchantIdentifier: '', enableGooglePay: false }],
    ['expo-splash-screen', { backgroundColor: CANVAS, imageWidth: 120 }],
    ['expo-notifications', { color: BRAND }],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Outpost uses your location only when you tap Near me, to sort events by distance.',
      },
    ],
    [
      'expo-calendar',
      {
        calendarPermission: 'Outpost adds events you join to your calendar when you ask it to.',
      },
    ],
  ],
  experiments: {
    tsconfigPaths: true,
  },
  extra: {
    linkDomain: LINK_DOMAIN || null,
    ...(EAS_PROJECT_ID && { eas: { projectId: EAS_PROJECT_ID } }),
  },
});
