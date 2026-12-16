import { linkTracker } from '../auth/throttle.js';
import { hashToken, newToken, TOKEN_PATTERN, VendorLinks } from './vendor-links.js';

describe('venue links (ADR 0049)', () => {
  it('mints 43-character base64url tokens and stores only their sha256', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const { token, hash } = newToken();
      expect(token).toMatch(TOKEN_PATTERN);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
      expect(hash).toBe(hashToken(token));
      expect(hash).not.toContain(token);
      seen.add(token);
    }
    expect(seen.size).toBe(50);
  });

  it('looks up nothing for a malformed token', async () => {
    const findUnique = vi.fn();
    const links = new VendorLinks({ vendorBookingLink: { findUnique } } as never);
    for (const bad of [undefined, 42, '', 'short', `${'a'.repeat(42)}=`, 'a'.repeat(44)]) {
      expect(await links.find(bad)).toBeNull();
    }
    expect(findUnique).not.toHaveBeenCalled();
    const { token, hash } = newToken();
    await links.find(token);
    expect(findUnique).toHaveBeenCalledWith({ where: { tokenHash: hash } });
  });
});

describe('LimitPerToken tracker', () => {
  const req = (body: unknown) => ({ ip: '10.0.0.1', user: undefined, body }) as never;

  it('counts per link, by hash, never the token itself', () => {
    const { token, hash } = newToken();
    const key = linkTracker(req({ token }));
    expect(key).toBe(`link:${hash}`);
    expect(key).not.toContain(token);
    // Two venues behind the same web server address get separate buckets.
    expect(linkTracker(req({ token: newToken().token }))).not.toBe(key);
  });

  it('falls back to the caller for anything that is not a token', () => {
    const a = linkTracker(req({ token: 'nope' }));
    expect(a).not.toMatch(/^link:/);
    expect(linkTracker(req(undefined))).toBe(a);
  });
});
