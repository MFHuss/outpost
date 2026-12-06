'use server';

import { redirect } from 'next/navigation';
import { eventInputSchema, eventUpdateSchema, zonedTimeToUtc } from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';

const TZ = 'America/Edmonton';

export interface EventFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

function startsAtFrom(date: string, time: string): string | undefined {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})/.exec(time);
  if (!d || !tm) return undefined;
  return zonedTimeToUtc(
    { year: +d[1]!, month: +d[2]!, day: +d[3]!, hour: +tm[1]!, minute: +tm[2]! },
    TZ,
  ).toISOString();
}

function readForm(formData: FormData) {
  const get = (k: string) => (formData.get(k) as string | null) ?? '';
  return {
    title: get('title'),
    description: get('description'),
    venueId: get('venueId'),
    startsAt: startsAtFrom(get('date'), get('time')),
    durationMinutes: get('durationMinutes'),
    minSpots: get('minSpots'),
    maxSpots: get('maxSpots'),
    visibility: get('visibility'),
    locationReveal: get('locationReveal'),
    tagIds: formData.getAll('tagIds').map(String),
    repeat: get('repeat') || 'none',
    coverMediaId: get('coverMediaId') || null,
    guestsCanInvite: get('guestsCanInvite') === 'true',
    // Only sent when the form offers a community choice.
    communityId: formData.has('communityId') ? get('communityId') || null : undefined,
  };
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  return Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
}

/** Screens 5.1 to 5.6: save a draft, or save and publish. */
export async function createEvent(
  intent: 'draft' | 'publish',
  _prev: EventFormState,
  formData: FormData,
): Promise<EventFormState> {
  const parsed = eventInputSchema.safeParse(readForm(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/events', { body: parsed.data });
  if (!data) return { error: errorKey(error) };
  if (intent === 'publish') {
    const published = await api.POST('/v1/events/{id}/publish', {
      params: { path: { id: data.id } },
    });
    if (!published.response.ok) {
      // The draft exists; send the host to it with the reason.
      redirect(
        `/e/${data.slug}/edit?error=${encodeURIComponent(errorKey(published.error as unknown))}`,
      );
    }
    redirect(`/e/${data.slug}/manage?published=1`);
  }
  redirect(`/e/${data.slug}/manage?saved=draft`);
}

/** Screen 5.10. */
export async function updateEvent(
  ids: {
    eventId: string;
    slug: string;
    /** As loaded, so unchanged references aren't re-checked (a co-host may not own them). */
    coverMediaId: string | null;
    communityId: string | null;
  },
  _prev: EventFormState,
  formData: FormData,
): Promise<EventFormState> {
  const form = readForm(formData);
  const input = {
    ...form,
    coverMediaId: form.coverMediaId === ids.coverMediaId ? undefined : form.coverMediaId,
    communityId: form.communityId === ids.communityId ? undefined : form.communityId,
  };
  // The update schema has no `repeat` and drops it.
  const parsed = eventUpdateSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const { error } = await api.PATCH('/v1/events/{id}', {
    params: { path: { id: ids.eventId } },
    body: parsed.data,
  });
  if (error) return { error: errorKey(error) };
  redirect(`/e/${ids.slug}/manage?saved=changes`);
}
