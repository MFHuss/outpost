'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ageWaitlistSchema, dateOfBirthSchema, profileSetupSchema } from '@outpost/validation';
import { errorCode, serverApi } from '@/lib/api';
import { ID_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '@/lib/session';

/** Error values are i18n keys; the form translates them. */
export interface FormState {
  error?: string;
  fieldErrors?: Record<string, string>;
  done?: boolean;
  /** Echoed back so the form keeps what was typed (React resets forms after an action). */
  values?: Record<string, string>;
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  return Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
}

/** Screen 1.4. */
export async function submitDateOfBirth(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = dateOfBirthSchema.safeParse({ dateOfBirth: formData.get('dateOfBirth') });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };

  const api = await serverApi();
  const { data, error } = await api.POST('/v1/onboarding/date-of-birth', { body: parsed.data });
  if (!data) {
    if (errorCode(error) === 'already_onboarded') redirect('/onboarding');
    return { error: 'errors.generic' };
  }

  if (data.status === 'not_yet') {
    // The API has removed the account; drop the session with it.
    const jar = await cookies();
    jar.delete(ID_TOKEN_COOKIE);
    jar.delete(REFRESH_TOKEN_COOKIE);
    redirect('/onboarding/not-yet');
  }
  redirect('/onboarding/profile');
}

/** Screen 1.4, "not yet" branch. */
export async function joinAgeWaitlist(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get('email') ?? '');
  const parsed = ageWaitlistSchema.safeParse({ email, consent: formData.get('consent') === 'on' });
  if (!parsed.success) return { values: { email }, fieldErrors: fieldErrors(parsed.error.issues) };

  const api = await serverApi();
  const { response } = await api.POST('/v1/onboarding/age-waitlist', { body: parsed.data });
  if (!response.ok) return { error: 'errors.generic' };
  return { done: true };
}

/** Screen 1.5. */
export async function saveProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = {
    displayName: String(formData.get('displayName') ?? ''),
    username: String(formData.get('username') ?? ''),
  };
  const parsed = profileSetupSchema.safeParse(values);
  if (!parsed.success) return { values, fieldErrors: fieldErrors(parsed.error.issues) };

  const api = await serverApi();
  const { data, error } = await api.PUT('/v1/me/profile', { body: parsed.data });
  if (!data) {
    if (errorCode(error) === 'username_taken') {
      return { values, fieldErrors: { username: 'errors.username.taken' } };
    }
    return { values, error: 'errors.generic' };
  }
  redirect('/onboarding/area');
}
