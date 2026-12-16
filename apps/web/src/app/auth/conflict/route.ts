import { redirect } from 'next/navigation';
import { errorCode, serverApi } from '@/lib/api';
import { endSession } from '@/lib/end-session';

/**
 * The person signed in with a method other than the one their email signed up
 * with, so the API refuses this session. End it, then show the reason on the
 * welcome screen. Left in place, the welcome screen sent them straight back to
 * onboarding, which sent them back to the welcome screen.
 *
 * A GET, because it is reached by redirect. It ends a session only after the
 * API confirms the conflict, so a link from elsewhere can't sign anyone out.
 */
export async function GET() {
  const api = await serverApi();
  const { error } = await api.GET('/v1/me');
  if (errorCode(error) !== 'email_in_use_other_method') redirect('/onboarding');
  await endSession();
  redirect('/?signIn=conflict');
}
