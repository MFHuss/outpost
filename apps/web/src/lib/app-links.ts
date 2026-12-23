// The iOS universal links association file (mobile review MOB-12, ticket SOC-APP-23).
// Only the event pages the app has a screen for open the app: `/e/<slug>` (the event)
// and `/e/<slug>/manage` (apps/mobile/src/app/e/[slug]/). Everything else stays on the
// web: `/e/<slug>/edit` and `/e/<slug>/calendar.ics` have no app screen, and
// `/auth/callback` above all, so a web sign-in code is never handed to the app.
//
// In Apple's patterns `*` also matches `/`, so `/e/*` alone would claim every path
// under an event. The rules are therefore ordered, first match wins: claim manage,
// exclude any other deeper path, then claim the event page.
//
// The team ID and bundle ID come from configuration (APPLE_TEAM_ID, IOS_BUNDLE_ID).
// Until both are set and well formed there is no file: the route answers 404 rather
// than serve a made-up app ID. File format follows Apple's applinks documentation
// (`appIDs` plus `components`, with the older `paths` key alongside for iOS 12 and
// earlier, where `NOT ` marks an exclusion); UNVERIFIED against a real device until
// the Apple account exists.

interface LinkRule {
  path: string;
  exclude?: true;
}

/** In order; the first rule that matches decides. */
export const APP_LINK_RULES: readonly LinkRule[] = [
  { path: '/e/*/manage' },
  { path: '/e/*/*', exclude: true },
  { path: '/e/*' },
];

const TEAM_ID = /^[A-Z0-9]{10}$/;
const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

type Component = { '/': string; exclude?: true };

export interface AppleAppSiteAssociation {
  applinks: {
    apps: [];
    details: { appIDs: string[]; appID: string; paths: string[]; components: Component[] }[];
  };
}

export function appleAppSiteAssociation(source: {
  APPLE_TEAM_ID?: string;
  IOS_BUNDLE_ID?: string;
}): AppleAppSiteAssociation | null {
  const teamId = source.APPLE_TEAM_ID?.trim() ?? '';
  const bundleId = source.IOS_BUNDLE_ID?.trim() ?? '';
  if (!TEAM_ID.test(teamId) || !BUNDLE_ID.test(bundleId)) return null;
  const appId = `${teamId}.${bundleId}`;
  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [appId],
          appID: appId,
          paths: APP_LINK_RULES.map((r) => (r.exclude ? `NOT ${r.path}` : r.path)),
          components: APP_LINK_RULES.map((r) =>
            r.exclude ? { '/': r.path, exclude: true } : { '/': r.path },
          ),
        },
      ],
    },
  };
}

// Android's counterpart. The app's own link filter decides which paths open it, so this
// file only names the app and its signing keys: Play's app signing key, and the upload key
// for builds installed outside Play. https://developer.android.com/training/app-links/configure-assetlinks
const PACKAGE = /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/;
const FINGERPRINT = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;

/** Null (no file) until the package and every fingerprint are well formed. */
export function androidAssetLinks(source: {
  ANDROID_PACKAGE?: string;
  /** SHA-256 fingerprints as Play Console shows them, comma separated. */
  ANDROID_CERT_SHA256?: string;
}) {
  const packageName = source.ANDROID_PACKAGE?.trim() ?? '';
  const keys = (source.ANDROID_CERT_SHA256 ?? '').split(',').map((k) => k.trim().toUpperCase());
  if (!PACKAGE.test(packageName) || !keys.every((k) => FINGERPRINT.test(k))) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: packageName,
        sha256_cert_fingerprints: keys,
      },
    },
  ];
}
