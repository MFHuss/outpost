// Pure helpers for where the app finds the API. No React Native imports, so
// they run under Vitest. String parsing rather than URL setters, which React
// Native's URL implementation has not always supported.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The Android emulator reaches the host machine's loopback at this address. */
export const ANDROID_EMULATOR_HOST = '10.0.2.2';

export interface ApiUrlContext {
  platform: string;
  /** Running on a real phone rather than a simulator or emulator. */
  isDevice: boolean;
  /**
   * The Metro dev server's `host:port` as the phone sees it (Expo's `hostUri`),
   * e.g. `192.168.1.20:8081`. Only set in development.
   */
  devServerHostUri?: string | null;
}

const URL_PARTS = /^(https?:\/\/)(\[[^\]]+\]|[^/:?#]+)(:\d+)?(.*)$/i;

/**
 * `localhost` means "this computer" only on the computer itself. On a phone or
 * an emulator, point it at the machine running the dev server instead.
 */
export function resolveApiUrl(raw: string | undefined, ctx: ApiUrlContext): string {
  const value = raw?.trim() || 'http://localhost:3001';
  const parts = URL_PARTS.exec(value);
  if (!parts) throw new Error(`EXPO_PUBLIC_API_URL is not an http(s) URL: ${value}`);
  const [, scheme = '', host = '', port = '', rest = ''] = parts;
  let nextHost = host;

  if (LOOPBACK.has(host.toLowerCase())) {
    const devHost = ctx.devServerHostUri?.split(':')[0];
    if (ctx.isDevice && devHost && !LOOPBACK.has(devHost)) nextHost = devHost;
    else if (ctx.platform === 'android' && !ctx.isDevice) nextHost = ANDROID_EMULATOR_HOST;
  }
  return `${scheme}${nextHost}${port}${rest}`.replace(/\/+$/, '');
}
