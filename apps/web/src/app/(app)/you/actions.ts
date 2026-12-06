'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  interestsSchema,
  notificationSettingsSchema,
  profileUpdateSchema,
  type ProfileUpdateInput,
} from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';
import { takeNextPath } from '@/lib/next-path';

export interface ProfileFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  return Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
}

async function save(
  profile: ProfileUpdateInput,
  tagIds?: string[],
): Promise<ProfileFormState | null> {
  const parsed = profileUpdateSchema.safeParse(profile);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const res = await api.PATCH('/v1/me/profile', { body: parsed.data });
  if (!res.response.ok) return { error: errorKey(res.error as unknown) };
  if (tagIds) {
    const interests = interestsSchema.safeParse({ tagIds });
    if (!interests.success) return { fieldErrors: fieldErrors(interests.error.issues) };
    const r = await api.PUT('/v1/me/interests', { body: interests.data });
    if (!r.response.ok) return { error: errorKey(r.error as unknown) };
  }
  return null;
}

const str = (f: FormData, k: string) => (f.get(k) as string | null) ?? '';

/** Onboarding step 3 (screen 1.6). */
export async function saveArea(
  _prev: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const failed = await save({
    neighbourhood: str(formData, 'neighbourhood'),
    newToCity: formData.get('newToCity') === 'on',
  });
  if (failed) return failed;
  redirect('/onboarding/interests');
}

/** Onboarding step 4 (screen 1.7). */
export async function saveInterests(
  _prev: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const failed = await save({}, formData.getAll('tagIds').map(String));
  if (failed) return failed;
  redirect('/onboarding/private-interests');
}

/** Onboarding step 4, skipped. The optional private step (1.8) still follows. */
export async function finishOnboarding(): Promise<void> {
  redirect('/onboarding/private-interests');
}

/** Leaves onboarding after the optional private step (1.8), saved or skipped. */
export async function leaveOnboarding(): Promise<void> {
  redirect(await takeNextPath());
}

/** Screen 9.1. */
export async function saveProfile(
  _prev: ProfileFormState,
  formData: FormData,
): Promise<ProfileFormState> {
  const failed = await save(
    {
      displayName: str(formData, 'displayName'),
      bio: str(formData, 'bio'),
      pronouns: str(formData, 'pronouns'),
      neighbourhood: str(formData, 'neighbourhood'),
      newToCity: formData.get('newToCity') === 'on',
    },
    formData.getAll('tagIds').map(String),
  );
  if (failed) return failed;
  revalidatePath('/you');
  redirect('/you?saved=1');
}

/** Screen 9.3. One toggle at a time, saved as it changes. */
export async function setEmailPref(key: string, on: boolean): Promise<void> {
  const parsed = notificationSettingsSchema.safeParse({ notificationPrefs: { [key]: on } });
  if (!parsed.success) return;
  const api = await serverApi();
  await api.PATCH('/v1/me/settings', { body: parsed.data });
  revalidatePath('/you/settings');
}
