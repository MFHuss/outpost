// Expo app config. Values that depend on accounts that don't exist yet (EAS
// project, store bundle IDs, the public web domain) come from the environment,
// so nothing here has to change when they arrive. See docs/architecture/mobile.md.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// Native splash and icon colours can't read the tokens at config time; theme.test.ts
// checks these match role.canvas and role.brand.
const CANVAS = '#e7d7bd';
const BRAND = '#b83a2a';

/** Placeholder until the store listings exist. A bundle ID can't change after the first store upload. */
const BUNDLE_ID = process.env.APP_BUNDLE_ID || 'app.outpost.mobile';
/** The public web domain for universal links and App Links, e.g. `outpost.example`. Unset means none. */
const LINK_DOMAIN = process.env.APP_LINK_DOMAIN || '';
/**
 * Paste the ID `eas init` prints here. It names the project and is not a secret. EAS CLI needs
 * it before it can read any value stored on Expo, so it cannot be one of those.
 */
const COMMITTED_PROJECT_ID = '';
/** Needed for Expo push tokens and for every EAS build. The variable wins over the line above. */
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID || COMMITTED_PROJECT_ID;
/** Which eas.json profile this is. Unset in tests, Metro and builds made on this machine. */
const BUILD_PROFILE = process.env.BUILD_PROFILE || '';
const RELEASE = !!BUILD_PROFILE && BUILD_PROFILE !== 'development';
/** Path of Firebase's google-services.json: an EAS file variable, or a local file. Never committed. */
const GOOGLE_SERVICES_JSON = process.env.GOOGLE_SERVICES_JSON || '';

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

/**
 * What the app and the libraries linked into it do with APIs Apple wants a reason for.
 * Collected from each library's PrivacyInfo.xcprivacy, because Apple does not read those
 * of statically linked pods reliably (https://docs.expo.dev/guides/apple-privacy/).
 * Reasons: https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons
 */
const REQUIRED_REASONS = {
  // React Native, expo-constants, expo-notifications, Stripe: the app's own settings.
  UserDefaults: ['CA92.1'],
  // React Native, expo-application, expo-file-system: files of the app, or ones the person picked.
  FileTimestamp: ['C617.1', '0A2A.1', '3B52.1'],
  // React Native and expo-device: timers.
  SystemBootTime: ['35F9.1'],
  // expo-file-system: room to write a file.
  DiskSpace: ['E174.1', '85F4.1'],
};

/** Kept on the server and tied to the account. docs/operations/store-listing.md says why for each. */
const COLLECTED_DATA = [
  'Name',
  'EmailAddress',
  'UserID',
  'DeviceID',
  'Contacts',
  'PhotosorVideos',
  'OtherUserContent',
  'PurchaseHistory',
  'OtherDataTypes',
];

const PRIVACY_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyAccessedAPITypes: Object.entries(REQUIRED_REASONS).map(([category, reasons]) => ({
    NSPrivacyAccessedAPIType: `NSPrivacyAccessedAPICategory${category}`,
    NSPrivacyAccessedAPITypeReasons: reasons,
  })),
  NSPrivacyCollectedDataTypes: COLLECTED_DATA.map((type) => ({
    NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  })),
};

type Env = Record<string, string | undefined>;

/**
 * What a preview or production build still lacks, all of it at once, so it stops before
 * giving an app that cannot start or never gets a push. `eas build` first reads this file on
 * the developer's machine, before it has fetched the values stored on Expo, and uploaded
 * files are never there (EAS CLI 28.5). So the project ID, which that fetch needs, is
 * checked everywhere and the rest only on the build machine (EAS_BUILD).
 */
export function missingSettings(
  env: Env,
  projectId: string,
  fileExists: (path: string) => boolean,
): string[] {
  const missing: string[] = [];
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(projectId))
    missing.push('EAS_PROJECT_ID: the project ID that `eas init` prints');
  if (!env.EAS_BUILD) return missing;

  const googleServices = env.GOOGLE_SERVICES_JSON;
  if (env.EAS_BUILD_PLATFORM !== 'ios' && !(googleServices && fileExists(googleServices)))
    missing.push(
      "GOOGLE_SERVICES_JSON: Firebase's google-services.json, as an EAS file variable (Android push)",
    );
  if (env.BUILD_PROFILE === 'production' && !env.APP_BUNDLE_ID)
    missing.push('APP_BUNDLE_ID: permanent after the first store upload, so no default here');
  // The finished app refuses to start without these (src/lib/release-config.ts).
  if (env.EXPO_PUBLIC_AUTH_MODE !== 'cognito') missing.push('EXPO_PUBLIC_AUTH_MODE: cognito');
  for (const name of ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_WEB_URL'])
    if (!env[name]?.startsWith('https://')) missing.push(`${name}: an https:// address`);
  for (const name of ['EXPO_PUBLIC_COGNITO_DOMAIN', 'EXPO_PUBLIC_COGNITO_CLIENT_ID'])
    if (!env[name]) missing.push(`${name}: from the Cognito user pool`);
  return missing;
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const missing = RELEASE
    ? missingSettings(process.env, EAS_PROJECT_ID, (path) => existsSync(resolve(projectRoot, path)))
    : [];
  if (missing.length)
    throw new Error(
      `This ${BUILD_PROFILE} build is missing settings (docs/architecture/mobile.md, "Making a build"):\n- ${missing.join('\n- ')}`,
    );
  return appConfig(config);
};

const appConfig = (config: Partial<ExpoConfig>): ExpoConfig => ({
  ...config,
  name: 'Outpost',
  slug: 'outpost',
  scheme: 'outpost',
  // The version people see: raise it by hand for each store release. Build numbers are
  // counted on Expo's side (eas.json, appVersionSource).
  version: '0.1.0',
  icon: './assets/icon.png',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  backgroundColor: CANVAS,
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    // ITSAppUsesNonExemptEncryption: only HTTPS, the keychain and Stripe's card encryption.
    config: { usesNonExemptEncryption: false },
    privacyManifests: PRIVACY_MANIFEST,
    ...(LINK_DOMAIN && { associatedDomains: [`applinks:${LINK_DOMAIN}`] }),
  },
  android: {
    package: BUNDLE_ID,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-foreground.png',
      monochromeImage: './assets/adaptive-monochrome.png',
      backgroundColor: CANVAS,
    },
    ...(GOOGLE_SERVICES_JSON && { googleServicesFile: GOOGLE_SERVICES_JSON }),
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
  // iOS permission texts. App Review wants one for every protected resource the linked
  // libraries can reach, used or not, and a true one:
  // https://developer.apple.com/documentation/uikit/requesting-access-to-protected-resources
  // The app never asks for the ones that say "does not use".
  plugins: [
    'expo-router',
    // Development builds only. Its plugin adds a second link scheme, which a release build
    // has no use for.
    ['expo-dev-client', { addGeneratedScheme: !RELEASE }],
    ['expo-secure-store', { faceIDPermission: 'Outpost does not use Face ID.' }],
    'expo-font',
    'expo-web-browser',
    // Card entry (CardField and 3-D Secure). No Apple Pay or Google Pay, so the merchant ID is empty
    // and adds no entitlement. Expo lists the module as included in Expo Go; this app is only
    // expected to take cards in a development build (UNVERIFIED either way).
    ['@stripe/stripe-react-native', { merchantIdentifier: '', enableGooglePay: false }],
    // Keep an image here: without one the Android build fails (drawable/splashscreen_logo not
    // found), because the splash theme always points at it.
    [
      'expo-splash-screen',
      { backgroundColor: CANVAS, image: './assets/splash.png', imageWidth: 120 },
    ],
    ['expo-notifications', { icon: './assets/notification.png', color: BRAND }],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Outpost uses your location only when you tap Near me, to sort events by distance.',
        locationAlwaysAndWhenInUsePermission:
          'Outpost uses your location only when you tap Near me, and never in the background.',
        locationAlwaysPermission:
          'Outpost uses your location only when you tap Near me, and never in the background.',
        motionUsagePermission: 'Outpost does not use motion data.',
      },
    ],
    // Recap photos (ADR 0050): the photo library only, no camera or microphone. iOS 14 and
    // later show the system picker without asking for this (UNVERIFIED on a device); the
    // text is there for older systems and for review.
    [
      'expo-image-picker',
      {
        photosPermission: 'Outpost opens your photos only to add the ones you choose to an event.',
        // iOS text only: the library can open the camera, this app never does. On Android the
        // permission is blocked above.
        cameraPermission: 'Outpost does not use the camera. You add photos from your library.',
        microphonePermission: false,
      },
    ],
    'expo-image',
    [
      'expo-calendar',
      {
        calendarPermission: 'Outpost adds events you join to your calendar when you ask it to.',
        remindersPermission: 'Outpost does not use your reminders.',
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
