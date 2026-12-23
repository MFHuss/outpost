'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { ageWaitlistSchema, dateOfBirthSchema, profileSetupSchema } from '@outpost/validation';
import { errorCode, serverApi } from '@/lib/api';
import { endSession } from '@/lib/end-session';
import { fromAskKey } from '@/lib/policy-ask';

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
  // The policy versions the form showed, if any is published (ADR 0052).
  const policies = formData.getAll('policy').map(String).map(fromAskKey);
  const parsed = dateOfBirthSchema.safeParse({
    dateOfBirth: formData.get('dateOfBirth'),
    ...(policies.length && { acceptedPolicies: policies }),
  });
  const unticked = policies.length > 0 && formData.get('agree') !== 'on';
  if (!parsed.success || unticked) {
    return {
      fieldErrors: {
        ...fieldErrors(parsed.error?.issues ?? []),
        ...(unticked && { agree: 'policies.required' }),
      },
    };
  }

  const api = await serverApi();
  const { data, error } = await api.POST('/v1/onboarding/date-of-birth', { body: parsed.data });
  if (!data) {
    if (errorCode(error) === 'already_onboarded') redirect('/onboarding');
    if (errorCode(error) === 'policy_changed') {
      // Published since the page was drawn, and the date was not stored: show it and ask.
      refresh();
      return { error: 'errors.api.policy_changed' };
    }
    return { error: 'errors.generic' };
  }

  if (data.status === 'not_yet') {
    // The API has removed the account; drop the session with it.
    await endSession();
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
    if (errorCode(error) === 'username_fixed') {
      return { values, fieldErrors: { username: 'errors.username.fixed' } };
    }
    return { values, error: 'errors.generic' };
  }
  redirect('/onboarding/area');
}
