import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { errorCode, serverApi } from '@/lib/api';
import { logoutUrl } from '@/lib/cognito';
import { endSession } from '@/lib/end-session';
import { env } from '@/lib/env';
import { conflictCookie } from '@/lib/session';

/**
 * The person signed in with a method other than the one their email signed up
 * with, so the API refuses this session. End it, then show the reason on the
 * welcome screen. Left in place, the welcome screen sent them straight back to
 * onboarding, which sent them back to the welcome screen.
 *
 * Cognito's own sign-in session ends too, through its /logout as Sign out does: while
 * it lasts, Sign in hands back a code for the same account without showing the page
 * where the other method can be chosen (E013). The reason travels in the op_conflict
 * cookie, because /logout returns only to the registered address (APP_URL). That
 * cookie also makes the next sign-in send prompt=login, in case /logout did not finish.
 *
 * A GET, because it is reached by redirect. It ends a session only after the
 * API confirms the conflict, so a link from elsewhere can't sign anyone out.
 */
export async function GET() {
  const api = await serverApi();
  const { error } = await api.GET('/v1/me');
  if (errorCode(error) !== 'email_in_use_other_method') redirect('/onboarding');
  await endSession();
  const { AUTH_MODE, APP_URL, COGNITO_DOMAIN, COGNITO_CLIENT_ID } = env();
  (await cookies()).set(conflictCookie(APP_URL));
  redirect(
    AUTH_MODE === 'cognito'
      ? logoutUrl({ domain: COGNITO_DOMAIN!, clientId: COGNITO_CLIENT_ID!, logoutUri: APP_URL })
      : '/',
  );
}
