import { accountQualifies, parseGrantRoleArgs } from './grant-role-args.js';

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
