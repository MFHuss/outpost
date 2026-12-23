import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import appConfig, {
  ANDROID_BLOCKED_PERMISSIONS,
  ANDROID_PERMISSIONS,
  missingSettings,
} from '../../app.config';
import { releaseConfigProblem } from './release-config';
import { colors } from './theme';

// Mobile review MOB-10 (docs/security/mobile-review-2026-12.md): the Android permission
// allow-list and what is blocked from the template and library manifests.
const config = appConfig({ config: {} } as Parameters<typeof appConfig>[0]);

describe('Android permissions', () => {
  it('asks for the allow-list and nothing it also blocks', () => {
    expect(config.android?.permissions).toEqual([...ANDROID_PERMISSIONS]);
    const allowed = new Set<string>(ANDROID_PERMISSIONS);
    expect(ANDROID_BLOCKED_PERMISSIONS.filter((p) => allowed.has(p))).toEqual([]);
  });

  it('blocks the calendar and storage permissions the app never uses', () => {
    const blocked = config.android?.blockedPermissions ?? [];
    for (const p of [
      'READ_CALENDAR',
      'WRITE_CALENDAR',
      'READ_EXTERNAL_STORAGE',
      'SYSTEM_ALERT_WINDOW',
    ])
      expect(blocked).toContain(`android.permission.${p}`);
  });

  it('keeps the permission expo-screen-capture needs at launch on Android 14 and later', () => {
    expect(ANDROID_PERMISSIONS).toContain('android.permission.DETECT_SCREEN_CAPTURE');
  });

  it('asks for no background location', () => {
    expect(ANDROID_PERMISSIONS.join(' ')).not.toMatch(/BACKGROUND_LOCATION/);
  });

  it("keeps expo-secure-store's plugin, which writes the backup rules that leave its storage out", () => {
    const plugin = config.plugins?.find((p) => p[0] === 'expo-secure-store');
    expect(plugin?.[1]).not.toHaveProperty('configureAndroidBackup');
  });

  it('opens the photo library for recap photos, never the camera, microphone or media storage', () => {
    const blocked = config.android?.blockedPermissions ?? [];
    for (const p of ['CAMERA', 'RECORD_AUDIO', 'READ_MEDIA_IMAGES', 'READ_EXTERNAL_STORAGE'])
      expect(blocked).toContain(`android.permission.${p}`);
    const picker = config.plugins?.find((p) => Array.isArray(p) && p[0] === 'expo-image-picker');
    // iOS needs a camera text because the library can open one. It must not promise a use.
    expect(picker?.[1]).toMatchObject({
      cameraPermission: expect.stringContaining('does not use the camera'),
      microphonePermission: false,
    });
    // A plain sentence on what the photos are used for, with no em dash.
    const text = (picker?.[1] as { photosPermission: string }).photosPermission;
    expect(text).toMatch(/^Outpost opens your photos only/);
    expect(text).not.toContain(String.fromCharCode(0x2014));
  });
});

describe('missingSettings', () => {
  const PROJECT = '0b6c4a52-6f0e-4c0f-9a51-3f1f6f6f2a10';
  const builder = {
    BUILD_PROFILE: 'production',
    EAS_BUILD: 'true',
    EAS_BUILD_PLATFORM: 'android',
    GOOGLE_SERVICES_JSON: '/tmp/google-services.json',
    APP_BUNDLE_ID: 'app.outpost.mobile',
    EXPO_PUBLIC_AUTH_MODE: 'cognito',
    EXPO_PUBLIC_API_URL: 'https://api.outpost.example',
    EXPO_PUBLIC_WEB_URL: 'https://outpost.example',
    EXPO_PUBLIC_COGNITO_DOMAIN: 'https://outpost.auth.ca-west-1.amazoncognito.com',
    EXPO_PUBLIC_COGNITO_CLIENT_ID: 'abc123',
  };
  const names = (env: Record<string, string | undefined>, project = PROJECT, exists = true) =>
    missingSettings(env, project, () => exists).map((line) => line.split(':')[0]);

  it('passes a complete build, which the finished app then agrees to start', () => {
    expect(names(builder)).toEqual([]);
    expect(
      releaseConfigProblem({
        isDev: false,
        authMode: builder.EXPO_PUBLIC_AUTH_MODE,
        apiUrl: builder.EXPO_PUBLIC_API_URL,
        webUrl: builder.EXPO_PUBLIC_WEB_URL,
        cognitoDomain: builder.EXPO_PUBLIC_COGNITO_DOMAIN,
        cognitoClientId: builder.EXPO_PUBLIC_COGNITO_CLIENT_ID,
      }),
    ).toBeNull();
  });

  it('asks only for the project ID before the build machine has the rest', () => {
    expect(names({ BUILD_PROFILE: 'preview' }, '')).toEqual(['EAS_PROJECT_ID']);
    expect(names({ BUILD_PROFILE: 'preview' })).toEqual([]);
  });

  it('wants the Firebase file for Android, and wants it to exist', () => {
    const preview = { ...builder, BUILD_PROFILE: 'preview', APP_BUNDLE_ID: '' };
    expect(names({ ...preview, GOOGLE_SERVICES_JSON: undefined })).toEqual([
      'GOOGLE_SERVICES_JSON',
    ]);
    expect(names(preview, PROJECT, false)).toEqual(['GOOGLE_SERVICES_JSON']);
    expect(names({ ...preview, EAS_BUILD_PLATFORM: 'ios' }, PROJECT, false)).toEqual([]);
  });

  it('names every missing value at once', () => {
    expect(names({ BUILD_PROFILE: 'production', EAS_BUILD: 'true' }, '')).toEqual([
      'EAS_PROJECT_ID',
      'GOOGLE_SERVICES_JSON',
      'APP_BUNDLE_ID',
      'EXPO_PUBLIC_AUTH_MODE',
      'EXPO_PUBLIC_API_URL',
      'EXPO_PUBLIC_WEB_URL',
      'EXPO_PUBLIC_COGNITO_DOMAIN',
      'EXPO_PUBLIC_COGNITO_CLIENT_ID',
    ]);
  });
});

describe('build profiles and artwork', () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

  it('builds on EAS with the same Node and pnpm as CI, and names each profile to the config', () => {
    const { build } = JSON.parse(read('eas.json'));
    expect(build.base.node).toBe(read('../../.nvmrc').trim());
    expect(`pnpm@${build.base.pnpm}`).toBe(JSON.parse(read('../../package.json')).packageManager);
    for (const profile of ['development', 'preview', 'production'])
      expect(build[profile]).toMatchObject({
        environment: profile,
        env: { BUILD_PROFILE: profile },
      });
  });

  it('points at artwork that exists, drawn in the token colours', () => {
    const paths = JSON.stringify(config).match(/\.\/assets\/[a-z-]+\.png/g) ?? [];
    expect(new Set(paths).size).toBe(5);
    for (const path of paths)
      expect(existsSync(new URL(`../../${path}`, import.meta.url)), path).toBe(true);
    const mark = read('assets/mark.svg');
    for (const colour of [colors.text, colors.brand, colors.accent])
      expect(mark).toContain(`fill="${colour}"`);
    expect(read('scripts/make-icons.mjs')).toContain(`BACKGROUND = '${colors.canvas}'`);
  });
});
