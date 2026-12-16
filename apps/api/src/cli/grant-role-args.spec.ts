import { accountQualifies, parseGrantRoleArgs, parseTrustHostArgs } from './grant-role-args.js';

describe('grant-role arguments (B098)', () => {
  it('reads a grant and a revoke', () => {
    expect(parseGrantRoleArgs(['@maya', 'moderator'])).toEqual({
      who: '@maya',
      role: 'moderator',
      revoke: false,
    });
    expect(parseGrantRoleArgs(['@maya', 'admin', '--revoke'])?.revoke).toBe(true);
  });

  it('refuses a mistyped flag instead of granting', () => {
    expect(parseGrantRoleArgs(['@maya', 'moderator', '--revok'])).toBeNull();
    expect(parseGrantRoleArgs(['@maya', 'moderator', '--revoke', 'extra'])).toBeNull();
    expect(parseGrantRoleArgs(['@maya', 'owner'])).toBeNull();
  });

  it('revokes from a suspended account, but grants only to an active one', () => {
    expect(accountQualifies('suspended', true)).toBe(true);
    expect(accountQualifies('suspended', false)).toBe(false);
    expect(accountQualifies('active', false)).toBe(true);
    expect(accountQualifies('deleted', true)).toBe(false);
  });
});

describe('trust-host arguments (F011)', () => {
  it('reads a grant and a revoke', () => {
    expect(parseTrustHostArgs(['@maya'])).toEqual({ who: '@maya', revoke: false });
    expect(parseTrustHostArgs(['@maya', '--revoke'])).toEqual({ who: '@maya', revoke: true });
  });

  it('refuses a mistyped flag or an extra argument instead of granting', () => {
    expect(parseTrustHostArgs(['@maya', '--revok'])).toBeNull();
    expect(parseTrustHostArgs(['@maya', 'revoke'])).toBeNull();
    expect(parseTrustHostArgs(['@maya', '--revoke', 'extra'])).toBeNull();
    expect(parseTrustHostArgs([])).toBeNull();
  });
});
