import 'server-only';
import { cache } from 'react';
import { serverApi } from '@/lib/api';
import { foundOrThrow } from '@/lib/found-or-throw';
import { cardProvider } from '@/lib/payments';

/** One fetch per request, shared by the page and its metadata. */
export const getEvent = cache(async (slug: string, invite?: string) => {
  const api = await serverApi();
  const answer = await api.GET('/v1/events/by-slug/{slug}', {
    params: { path: { slug }, query: invite ? { invite } : {} },
  });
  // Null only when the API said no (404, or a refusal that must look like one).
  return foundOrThrow(answer, 'the event');
});

/** Friends who can be invited, plus the viewer's crews (screen 4.10). */
export async function getInviteOptions(eventId: string) {
  const api = await serverApi();
  const [invitable, crews] = await Promise.all([
    api.GET('/v1/events/{id}/invitable', { params: { path: { id: eventId } } }),
    api.GET('/v1/me/crews'),
  ]);
  // A 403 (not going, or guest invites off) means there is nothing to offer.
  if (!invitable.data) return null;
  return {
    friends: invitable.data,
    crews: (crews.data ?? [])
      .filter((c) => c.members.length > 0)
      .map((c) => ({ id: c.id, name: c.name, usernames: c.members.map((m) => m.username) })),
  };
}

/** Who else was there, for feedback and saving people (screen 4.13). */
export async function getPeopleAtEvent(eventId: string) {
  const api = await serverApi();
  const { data } = await api.GET('/v1/events/{id}/people', { params: { path: { id: eventId } } });
  return data ?? null;
}

/**
 * Everything the paid panel needs (screens 4.2, 4.6 to 4.9), for a signed-in guest. The refund
 * preview for the leave sheet is not here: the sheet asks for it each time it opens.
 */
export async function getPaidState(eventId: string) {
  const api = await serverApi();
  const [{ data: mine, error }, { data: cards }, provider] = await Promise.all([
    api.GET('/v1/events/{id}/payment/me', { params: { path: { id: eventId } } }),
    api.GET('/v1/me/payment-methods'),
    cardProvider(api),
  ]);
  // Null only when payments are off. Anything else that failed is not "not available yet".
  if (!provider) return null;
  // The API refuses a suspended account everywhere (auth guard): say so, not "try again".
  if ((error as { code?: unknown } | undefined)?.code === 'account_suspended') {
    return 'suspended' as const;
  }
  if (!mine) return 'unavailable' as const;
  return { mine, cards: cards ?? [], provider };
}
