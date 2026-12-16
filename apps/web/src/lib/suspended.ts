import { redirect } from 'next/navigation';

/**
 * Signed-in pages that ask the API for something (not for /v1/me) send a suspended account to
 * its own page, as /onboarding does (E014): the API refuses it with 403 `account_suspended`, and
 * without this the page would show an empty list as if that were true. Pass the `error` of any
 * API call; anything else is left to the page.
 */
export function redirectIfSuspended(error: unknown): void {
  if ((error as { code?: string } | undefined)?.code === 'account_suspended') {
    redirect('/suspended');
  }
}
