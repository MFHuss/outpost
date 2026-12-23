// Deleting the account from the app (screen 9.8), as the web does. The API's deletion can't
// be refused for events being hosted or payments still open: it deals with those itself
// (AccountService.delete). So the only outcomes are gone, not allowed, or no clear answer.
import type { QueryClient } from '@tanstack/react-query';
import { api, ApiRequestError, unwrap } from './api';
import { sessionRevocation, signOutOffline } from './auth';
import { clearNoticesOnPhone } from './push';
import { deleteSecure } from './secure-store';
import { CHAT_LINKS_SEEN_KEY } from './storage-keys';

/** Whether what was typed is the person's username, with or without the @, as on the web. */
export function confirmsDeletion(typed: string, username: string): boolean {
  const name = username.trim().toLowerCase();
  return name !== '' && typed.trim().replace(/^@/, '').toLowerCase() === name;
}

export type DeletionOutcome = 'deleted' | 'signedOut' | 'unknown' | 'refused';

/**
 * What a failed request means. `account_deleted` is the API's answer to a second try after
 * the first one's answer was lost, so the account is gone. Any other 401 (or a 429
 * `invalid_token`) ended the session first. No answer, or a 5xx from something in between,
 * says nothing about the account; trying again is safe.
 */
export function outcomeOfError(error: unknown): DeletionOutcome {
  if (!(error instanceof ApiRequestError)) return 'unknown';
  if (error.code === 'account_deleted') return 'deleted';
  if (error.status === 401 || error.code === 'invalid_token') return 'signedOut';
  return error.status >= 500 ? 'unknown' : 'refused';
}

/**
 * Deletes the account, then leaves this phone signed out with nothing of theirs on it. The
 * API drops every push token in the same transaction; ending the session forgets this
 * phone's copy and its registration. Local state goes at once and the refresh token is
 * revoked after, without the browser step, as on the under-18 path: a slow network must
 * not keep a deleted account on the phone. The next sign-in opens the sign-out page first.
 */
export async function deleteAccount(
  queryClient: QueryClient,
): Promise<{ outcome: DeletionOutcome; error?: unknown }> {
  // Captured first: a 401 clears the session before this function hears about it.
  const revoke = sessionRevocation();
  try {
    await unwrap(api.POST('/v1/me/delete-account', { body: { confirm: true } }));
  } catch (error) {
    const outcome = outcomeOfError(error);
    if (outcome !== 'deleted') return { outcome, error };
  }
  await signOutOffline(queryClient, revoke);
  await Promise.all([clearNoticesOnPhone(), deleteSecure(CHAT_LINKS_SEEN_KEY).catch(() => {})]);
  return { outcome: 'deleted' };
}
