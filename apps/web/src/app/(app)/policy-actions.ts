'use server';

import { cookies } from 'next/headers';
import { refresh } from 'next/cache';
import { acceptPoliciesSchema } from '@outpost/validation';
import { errorCode, errorKey, serverApi } from '@/lib/api';
import { env } from '@/lib/env';
import { leaveIfSignedOut } from '@/lib/next-path';
import { fromAskKey, putOffValue } from '@/lib/policy-ask';
import { policyLaterCookie } from '@/lib/session';
import { redirectIfSuspended } from '@/lib/suspended';

export interface PolicyFormState {
  /** An i18n key. */
  error?: string;
}

const shown = (formData: FormData) =>
  acceptPoliciesSchema.safeParse({ accept: formData.getAll('policy').map(String).map(fromAskKey) });

/** Records agreement to exactly the versions the form showed. Repeats are harmless (ADR 0052). */
export async function acceptPolicies(
  _prev: PolicyFormState,
  formData: FormData,
): Promise<PolicyFormState> {
  const parsed = shown(formData);
  if (!parsed.success) return { error: 'errors.generic' };

  const result = await serverApi()
    .then((api) => api.POST('/v1/me/policies', { body: parsed.data }))
    .catch(() => null);
  if (!result) return { error: 'errors.generic' };
  const { data, error, response } = result;
  if (!data) {
    redirectIfSuspended(error);
    await leaveIfSignedOut(response.status, error, String(formData.get('path') ?? ''));
    // Published while they were reading: show the new version, and say why.
    if (errorCode(error) === 'policy_changed') refresh();
    return { error: errorKey(error) };
  }
  // The page they were going to is under the question: draw it again without it.
  refresh();
  return {};
}

/** "Not now": asked again at the next sign-in, or when a newer version is published. */
export async function putOffPolicies(formData: FormData): Promise<void> {
  const parsed = shown(formData);
  if (!parsed.success) return;
  const value = putOffValue(parsed.data.accept);
  (await cookies()).set(policyLaterCookie(value, env().APP_URL));
  refresh();
}
