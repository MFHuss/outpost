'use server';

import { redirect } from 'next/navigation';
import { eventInputSchema, eventUpdateSchema } from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';
import { startsAtFrom } from './plan-form';
import { centsFrom } from './price';

export interface EventFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
}

function sameInstant(a: string | undefined, b: string) {
  return a !== undefined && Date.parse(a) === Date.parse(b);
}

/** An API that can't be reached answers like any other failure, so the form keeps its text. */
const unreachable = () => ({ data: undefined, error: undefined, response: undefined });

function readForm(formData: FormData) {
  const get = (k: string) => (formData.get(k) as string | null) ?? '';
  // Emptied, a text is cleared; a form without the field leaves it alone.
  const optional = (k: string) => (formData.has(k) ? get(k) : undefined);
  return {
    title: get('title'),
    description: get('description'),
    hostNote: optional('hostNote'),
    arrivalNote: optional('arrivalNote'),
    dayPlan: optional('dayPlan'),
    // Either a public venue or a private address, never both.
    venueId: formData.has('privateAddress') ? undefined : get('venueId'),
    privatePlace: formData.has('privateAddress')
      ? {
          address: get('privateAddress'),
          areaName: get('areaName'),
          lat: get('areaLat'),
          lng: get('areaLng'),
        }
      : undefined,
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
    // Only sent when the form shows an editable price (screen 5.4).
    ...(formData.has('price') && {
      priceCents: centsFrom(get('price')),
      refundPolicy: get('refundPolicy') || undefined,
      goNoGoHoursBefore: get('goNoGoHoursBefore') || undefined,
    }),
  };
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  return Object.fromEntries(
    issues.map((i) => {
      // An unreadable price reaches the schema as NaN, whose message is not copy.
      if (i.path[0] === 'priceCents' && !i.message.startsWith('errors.')) {
        return ['priceCents', 'errors.event.priceUnreadable'];
      }
      if (i.path[0] !== 'privatePlace') return [String(i.path[0]), i.message];
      // The area picker supplies the name and point; the address is typed.
      return [i.path[1] === 'address' ? 'privateAddress' : 'privateArea', i.message];
    }),
  );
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
  const { data, error } = await api.POST('/v1/events', { body: parsed.data }).catch(unreachable);
  if (!data) return { error: errorKey(error) };
  if (intent === 'publish') {
    const published = await api
      .POST('/v1/events/{id}/publish', { params: { path: { id: data.id } } })
      .catch(unreachable);
    if (!published.response?.ok) {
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
    /** The saved private place, to send it only when it changed (a change tells guests). */
    privateKey: string | null;
    /** The saved start. A paid event's start is locked once published, so send it only when it moved. */
    startsAt: string;
  },
  _prev: EventFormState,
  formData: FormData,
): Promise<EventFormState> {
  const form = readForm(formData);
  const input = {
    ...form,
    coverMediaId: form.coverMediaId === ids.coverMediaId ? undefined : form.coverMediaId,
    communityId: form.communityId === ids.communityId ? undefined : form.communityId,
    startsAt: sameInstant(form.startsAt, ids.startsAt) ? undefined : form.startsAt,
  };
  // The update schema has no `repeat` and drops it.
  const key = input.privatePlace
    ? [
        input.privatePlace.address,
        input.privatePlace.areaName,
        input.privatePlace.lat,
        input.privatePlace.lng,
      ].join('|')
    : null;
  if (key !== null && key === ids.privateKey) delete input.privatePlace;
  const parsed = eventUpdateSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const { error, response } = await api
    .PATCH('/v1/events/{id}', {
      params: { path: { id: ids.eventId } },
      body: parsed.data,
    })
    .catch(unreachable);
  if (!response?.ok) return { error: errorKey(error) };
  redirect(`/e/${ids.slug}/manage?saved=changes`);
}
