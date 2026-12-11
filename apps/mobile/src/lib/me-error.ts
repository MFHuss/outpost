// Which screen the signed-in layout shows when GET /v1/me fails (mobile review MOB-2).
export type MeErrorScreen = 'suspended' | 'retry' | 'none';

/**
 * `account_suspended` is the 403 from the API's AuthGuard: the person needs a
 * sign-out and an appeal contact, not a retry button. `account_deleted` is a 401
 * that the API client already turns into a sign-out, so there is nothing to show.
 * Anything else, including a network failure (no code), can be retried.
 */
export function meErrorScreen(code: string | undefined): MeErrorScreen {
  if (code === 'account_suspended') return 'suspended';
  if (code === 'account_deleted') return 'none';
  return 'retry';
}
