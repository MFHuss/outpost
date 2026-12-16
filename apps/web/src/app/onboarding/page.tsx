import { redirect } from 'next/navigation';
import { errorCode, serverApi } from '@/lib/api';
import { sessionRefused } from '@/lib/session-refused';

/** Sends a signed-in person to their next onboarding step, or home. */
export default async function OnboardingRouter() {
  const api = await serverApi();
  const { data, error, response } = await api.GET('/v1/me');

  if (errorCode(error) === 'email_in_use_other_method') redirect('/auth/conflict');
  // Every signed-in page sends a suspended account here (currentMe() is null for it).
  if (errorCode(error) === 'account_suspended') redirect('/suspended');
  if (sessionRefused(response.status, error)) redirect('/auth/sign-in');
  if (!data) throw new Error(`GET /v1/me failed with ${response.status}`);

  if (data.status === 'pending_onboarding') redirect('/onboarding/age');
  if (!data.profile) redirect('/onboarding/profile');
  redirect('/auth/next');
}
