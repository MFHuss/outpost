// Reads a JWT's expiry without verifying it (the API verifies every token).
// Plain base64url decoding, so it needs neither Buffer nor atob.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function base64UrlDecode(input: string): string {
  const clean = input.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const value = ALPHABET.indexOf(ch);
    if (value < 0) throw new Error('Invalid base64url');
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return decodeUtf8(bytes);
}

function decodeUtf8(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i++]!;
    let cp: number;
    if (b < 0x80) cp = b;
    else if (b < 0xe0) cp = ((b & 0x1f) << 6) | (bytes[i++]! & 0x3f);
    else if (b < 0xf0) cp = ((b & 0x0f) << 12) | ((bytes[i++]! & 0x3f) << 6) | (bytes[i++]! & 0x3f);
    else
      cp =
        ((b & 0x07) << 18) |
        ((bytes[i++]! & 0x3f) << 12) |
        ((bytes[i++]! & 0x3f) << 6) |
        (bytes[i++]! & 0x3f);
    out += String.fromCodePoint(cp);
  }
  return out;
}

export function jwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split('.')[1];
    if (!part) return null;
    const payload: unknown = JSON.parse(base64UrlDecode(part));
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Seconds until the token's `exp`; 0 or less when expired or unreadable. */
export function secondsUntilExpiry(jwt: string, now = Date.now()): number {
  const exp = jwtPayload(jwt)?.exp;
  return typeof exp === 'number' ? exp - Math.floor(now / 1000) : 0;
}

/** Refresh this long before expiry, so a request never leaves with a dying token. */
export const REFRESH_MARGIN_SECONDS = 5 * 60;

export function needsRefresh(jwt: string | null | undefined, now = Date.now()): boolean {
  return !jwt || secondsUntilExpiry(jwt, now) <= REFRESH_MARGIN_SECONDS;
}
