import { signedInBefore, subHash } from './removed-identity.js';

describe('removed identities (B009)', () => {
  const removedAt = new Date('2026-12-16T15:00:00.700Z');
  const seconds = (iso: string) => Date.parse(iso) / 1000;

  it('refuses a sign-in from before the removal, or one with no time', () => {
    expect(signedInBefore(seconds('2026-12-16T14:59:59Z'), removedAt)).toBe(true);
    expect(signedInBefore(undefined, removedAt)).toBe(true);
  });

  it('lets a sign-in from the same second or later through (token times are whole seconds)', () => {
    expect(signedInBefore(seconds('2026-12-16T15:00:00Z'), removedAt)).toBe(false);
    expect(signedInBefore(seconds('2026-12-16T15:00:01Z'), removedAt)).toBe(false);
  });

  it('keeps only a one-way hash of the subject', () => {
    expect(subHash('local-abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(subHash('local-abc')).not.toContain('abc');
  });
});
