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

/**
 * What the Android app asks for, and nothing else (mobile review MOB-10). Expo's
 * `permissions` only adds to the manifest, so the allow-list is enforced by blocking
 * what the template and the libraries add on their own (a `tools:node="remove"` entry,
 * applied when Gradle merges the library manifests). Findings from `expo prebuild`
 * are in docs/architecture/mobile.md, "Release build checks"; app-config.test.ts
 * keeps the two lists apart.
 */
export const ANDROID_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  // Near me (expo-location, foreground only).
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  // expo-haptics on the join button.
  'android.permission.VIBRATE',
  // expo-screen-capture 57 calls Activity.registerScreenCaptureCallback on API 34 and up,
  // in OnCreate and on every return to the foreground, with no catch
  // (ScreenCaptureModule.kt). That call needs this normal (install-time) permission, so
  // blocking it would very likely crash the app at launch on Android 14 and later.
  'android.permission.DETECT_SCREEN_CAPTURE',
] as const;

export const ANDROID_BLOCKED_PERMISSIONS = [
  // expo-calendar's plugin. "Add to calendar" opens the system form (ACTION_INSERT), which needs neither.
  'android.permission.READ_CALENDAR',
  'android.permission.WRITE_CALENDAR',
  // The prebuild template, expo-file-system (app-private folders only) and
  // expo-screen-capture's screenshot listener below API 34, which checks for these
  // before it registers (ScreenShotEventEmitter.kt), so without them it just stays off.
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  // expo-image-picker (recap photos) declares the camera and, by default, the microphone. The
  // app only opens the photo library, through the system photo picker, which needs no
  // permission (UNVERIFIED on a device). The plugin below also blocks these two.
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  // expo-image's Glide set-up, to retry loads when the network comes back. Glide checks for it
  // and does without when it is missing (UNVERIFIED on a device).
  'android.permission.ACCESS_NETWORK_STATE',
  // The template's main manifest; React Native's dev menu overlay, which a release build has none of.
  'android.permission.SYSTEM_ALERT_WINDOW',
  // expo-notifications, to restore scheduled local notifications after a reboot. The app schedules
  // none; without it the boot receiver is simply never called.
  'android.permission.RECEIVE_BOOT_COMPLETED',
] as const;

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
    permissions: [...ANDROID_PERMISSIONS],
    blockedPermissions: [...ANDROID_BLOCKED_PERMISSIONS],
    ...(LINK_DOMAIN && {
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          // Also catches /e/<slug>/edit and /calendar.ics, which no pattern that every
          // Android version reads can leave out; src/app/+native-intent.tsx sends those on
          // to the browser.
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
    // Android's splash theme always points at an image, so without one the build fails
    // ("drawable/splashscreen_logo not found"). A transparent pixel until there is a logo.
    [
      'expo-splash-screen',
      { backgroundColor: CANVAS, image: './assets/splash-blank.png', imageWidth: 120 },
    ],
    ['expo-notifications', { color: BRAND }],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Outpost uses your location only when you tap Near me, to sort events by distance.',
      },
    ],
    // Recap photos (ADR 0050): the photo library only, no camera or microphone. iOS 14 and
    // later show the system picker without asking for this (UNVERIFIED on a device); the
    // text is there for older systems and for review.
    [
      'expo-image-picker',
      {
        photosPermission: 'Outpost opens your photos only to add the ones you choose to an event.',
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    'expo-image',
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
