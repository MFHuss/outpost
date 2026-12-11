'use server';

import { redirect } from 'next/navigation';
import { profileSetupSchema } from '@outpost/validation';
import { errorCode, errorKey, serverApi } from '@/lib/api';
import type { FormState } from '../actions';

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  return Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
}

/**
 * Screen 1.5 with the optional photo. The profile has to exist before a photo
 * can be attached, so this sets it up first, then attaches the upload.
 */
export async function saveProfileWithPhoto(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = {
    displayName: String(formData.get('displayName') ?? ''),
    username: String(formData.get('username') ?? ''),
  };
  const avatarMediaId = String(formData.get('avatarMediaId') ?? '');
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
  if (avatarMediaId) {
    const res = await api.PATCH('/v1/me/profile', { body: { avatarMediaId } });
    // The profile is saved; a photo problem can be fixed later from Edit profile.
    if (!res.response.ok) return { values, error: errorKey(res.error), done: true };
  }
  redirect('/onboarding/area');
}
