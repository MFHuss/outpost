/** The arguments of `grant-role`, kept apart from the script so they can be tested. */
export type GrantRoleArgs = { who: string; role: 'moderator' | 'admin'; revoke: boolean };

/** Null for anything else, a mistyped flag included: it must not become a grant (B098). */
export function parseGrantRoleArgs(argv: string[]): GrantRoleArgs | null {
  const [who, role, flag, ...rest] = argv;
  if (!who || (role !== 'moderator' && role !== 'admin') || rest.length) return null;
  if (flag !== undefined && flag !== '--revoke') return null;
  return { who, role, revoke: flag === '--revoke' };
}

/** The arguments of `trust-host`, parsed as strictly as grant-role's (F011). */
export type TrustHostArgs = { who: string; revoke: boolean };

/** Null for anything else: a mistyped `--revoke` must not become a grant. */
export function parseTrustHostArgs(argv: string[]): TrustHostArgs | null {
  const [who, flag, ...rest] = argv;
  if (!who || rest.length) return null;
  if (flag !== undefined && flag !== '--revoke') return null;
  return { who, revoke: flag === '--revoke' };
}

/**
 * A role is granted only to an active account, but revoked from any account that
 * still exists (B098): a suspended moderator must lose the role before anyone
 * restores them, or the restore hands the role straight back.
 */
export function accountQualifies(status: string, revoke: boolean): boolean {
  return revoke ? status !== 'deleted' : status === 'active';
}
