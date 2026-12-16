'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Schemas } from '@outpost/api-client';
import { venueBookingAskSchema } from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';
import { sessionRefused } from '@/lib/session-refused';

// The host asks the venue (ADR 0049). Its own file: the manage page's other
// actions live in ./actions.ts, which other work changes too.

export interface VenueAskState {
  error?: string;
  fieldErrors?: Record<string, string>;
  /** What the API says the venue will get, for the note and setting that were sent. */
  preview?: Schemas['VenueBookingPreviewDto'];
  /** The note and setting the preview was made for, so a later change marks it stale. */
  previewFor?: { note: string; shareEmail: boolean };
  done?: boolean;
}

type Ids = { eventId: string; slug: string };

function readAsk(formData: FormData) {
  const note = String(formData.get('note') ?? '');
  const shareEmail = formData.get('shareEmail') === 'on';
  const parsed = venueBookingAskSchema.safeParse({ note: note || undefined, shareEmail });
  return { note, shareEmail, parsed };
}

const noteError = (message: string | undefined) => {
  const key = message === 'note_has_link' ? 'errors.api.note_has_link' : 'errors.join.noteLong';
  return { error: key, fieldErrors: { note: key } };
};

/** Preview or send, by the button pressed. Never shows a request that the API didn't accept. */
export async function venueAsk(
  ids: Ids,
  _prev: VenueAskState,
  formData: FormData,
): Promise<VenueAskState> {
  const { note, shareEmail, parsed } = readAsk(formData);
  if (!parsed.success) return noteError(parsed.error.issues[0]?.message);
  const api = await serverApi();
  const path = { id: ids.eventId };
  if (formData.get('intent') === 'preview') {
    const { data, error, response } = await api.POST('/v1/events/{id}/venue-booking/preview', {
      params: { path },
      body: parsed.data,
    });
    if (sessionRefused(response.status, error))
      redirect(`/auth/sign-in?next=/e/${ids.slug}/manage`);
    if (!data) return { error: errorKey(error) };
    return { preview: data, previewFor: { note, shareEmail } };
  }
  const { error, response } = await api.POST('/v1/events/{id}/venue-booking', {
    params: { path },
    body: parsed.data,
  });
  if (sessionRefused(response.status, error)) redirect(`/auth/sign-in?next=/e/${ids.slug}/manage`);
  if (!response.ok) {
    const key = errorKey(error);
    return key === 'errors.api.note_has_link' ? noteError('note_has_link') : { error: key };
  }
  revalidatePath(`/e/${ids.slug}/manage`);
  return { done: true };
}

export async function withdrawVenueRequest(ids: Ids): Promise<{ error?: string }> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/events/{id}/venue-booking', {
    params: { path: { id: ids.eventId } },
  });
  if (sessionRefused(response.status, error)) redirect(`/auth/sign-in?next=/e/${ids.slug}/manage`);
  if (!response.ok) return { error: errorKey(error) };
  revalidatePath(`/e/${ids.slug}/manage`);
  return {};
}
