// The iOS universal links association file (mobile review MOB-12, ticket SOC-APP-23).
// Only event pages open the app, matching the Android App Links filter for `/e/`
// in apps/mobile/app.config.ts. Everything else, `/auth/callback` above all, stays
// on the web, so a web sign-in code is never handed to the app.
//
// The team ID and bundle ID come from configuration (APPLE_TEAM_ID, IOS_BUNDLE_ID).
// Until both are set and well formed there is no file: the route answers 404 rather
// than serve a made-up app ID. File format follows Apple's applinks documentation
// (`appIDs` plus `components`, with the older `paths` key alongside for iOS 12 and
// earlier); UNVERIFIED against a real device until the Apple account exists.

/** Paths that open the app. Keep in step with the Android intent filter. */
export const APP_LINK_PATHS = ['/e/*'] as const;

const TEAM_ID = /^[A-Z0-9]{10}$/;
const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

export interface AppleAppSiteAssociation {
  applinks: {
    apps: [];
    details: { appIDs: string[]; appID: string; paths: string[]; components: { '/': string }[] }[];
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
          paths: [...APP_LINK_PATHS],
          components: APP_LINK_PATHS.map((path) => ({ '/': path })),
        },
      ],
    },
  };
}
