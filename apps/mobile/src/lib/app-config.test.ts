import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import appConfig, { ANDROID_BLOCKED_PERMISSIONS, ANDROID_PERMISSIONS } from '../../app.config';

// Mobile review MOB-10 (docs/security/mobile-review-2026-12.md): the Android permission
// allow-list and what is blocked from the template and library manifests.
const config = appConfig({ config: {} } as Parameters<typeof appConfig>[0]);

it('gives the splash screen an image that exists, or the Android build fails', () => {
  const splash = config.plugins?.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen');
  const { image } = splash?.[1] as { image: string };
  expect(existsSync(new URL(`../../${image}`, import.meta.url))).toBe(true);
});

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
    expect(config.plugins).toContain('expo-secure-store');
  });

  it('opens the photo library for recap photos, never the camera, microphone or media storage', () => {
    const blocked = config.android?.blockedPermissions ?? [];
    for (const p of ['CAMERA', 'RECORD_AUDIO', 'READ_MEDIA_IMAGES', 'READ_EXTERNAL_STORAGE'])
      expect(blocked).toContain(`android.permission.${p}`);
    const picker = config.plugins?.find((p) => Array.isArray(p) && p[0] === 'expo-image-picker');
    expect(picker?.[1]).toMatchObject({ cameraPermission: false, microphonePermission: false });
    // A plain sentence on what the photos are used for, with no em dash.
    const text = (picker?.[1] as { photosPermission: string }).photosPermission;
    expect(text).toMatch(/^Outpost opens your photos only/);
    expect(text).not.toContain(String.fromCharCode(0x2014));
  });
});
