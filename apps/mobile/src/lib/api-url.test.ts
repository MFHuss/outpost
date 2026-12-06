import { describe, expect, it } from 'vitest';
import { ANDROID_EMULATOR_HOST, resolveApiUrl } from './api-url';

describe('resolveApiUrl', () => {
  const ios = { platform: 'ios', isDevice: false };

  it('defaults to the local API', () => {
    expect(resolveApiUrl(undefined, ios)).toBe('http://localhost:3001');
    expect(resolveApiUrl('  ', ios)).toBe('http://localhost:3001');
  });

  it('leaves real hosts alone and trims a trailing slash', () => {
    expect(
      resolveApiUrl('https://api.example.test/', { platform: 'android', isDevice: false }),
    ).toBe('https://api.example.test');
  });

  it('points the Android emulator at the host machine', () => {
    expect(resolveApiUrl('http://localhost:3001', { platform: 'android', isDevice: false })).toBe(
      `http://${ANDROID_EMULATOR_HOST}:3001`,
    );
    expect(
      resolveApiUrl('http://127.0.0.1:3001/v1', { platform: 'android', isDevice: false }),
    ).toBe(`http://${ANDROID_EMULATOR_HOST}:3001/v1`);
  });

  it('keeps localhost on the iOS simulator, which shares the Mac network', () => {
    expect(resolveApiUrl('http://localhost:3001', ios)).toBe('http://localhost:3001');
  });

  it("uses the dev server's LAN address on a real phone", () => {
    expect(
      resolveApiUrl('http://localhost:3001', {
        platform: 'android',
        isDevice: true,
        devServerHostUri: '192.168.1.20:8081',
      }),
    ).toBe('http://192.168.1.20:3001');
  });

  it('rejects something that is not an http URL', () => {
    expect(() => resolveApiUrl('ftp://x', ios)).toThrow();
  });
});
