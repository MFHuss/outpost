import 'server-only';
import { cache } from 'react';
import { serverApi } from '@/lib/api';
import { cardProvider } from '@/lib/payments';

/** One fetch per request, shared by the page and its metadata. */
export const getEvent = cache(async (slug: string, invite?: string) => {
  const api = await serverApi();
  const { data } = await api.GET('/v1/events/by-slug/{slug}', {
    params: { path: { slug }, query: invite ? { invite } : {} },
  });
  return data ?? null;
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
      .map((c) => ({ id: c.id, name: c.name, size: c.members.length })),
  };
}

/** Who else was there, for feedback and saving people (screen 4.13). */
export async function getPeopleAtEvent(eventId: string) {
  const api = await serverApi();
  const { data } = await api.GET('/v1/events/{id}/people', { params: { path: { id: eventId } } });
  return data ?? null;
}

/** Everything the paid panel needs (screens 4.2, 4.6 to 4.9), for a signed-in guest. */
export async function getPaidState(eventId: string) {
  const api = await serverApi();
  const [{ data: mine }, { data: cards }, provider] = await Promise.all([
    api.GET('/v1/events/{id}/payment/me', { params: { path: { id: eventId } } }),
    api.GET('/v1/me/payment-methods'),
    cardProvider(api),
  ]);
  if (!mine || !provider) return null;
  const preview =
    mine.status === 'going'
      ? (
          await api.GET('/v1/events/{id}/payment/cancel-preview', {
            params: { path: { id: eventId } },
          })
        ).data
      : undefined;
  return { mine, cards: cards ?? [], provider, preview: preview ?? null };
}
