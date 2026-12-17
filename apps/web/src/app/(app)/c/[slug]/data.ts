import 'server-only';
import { cache } from 'react';
import { serverApi } from '@/lib/api';
import { foundOrThrow } from '@/lib/found-or-throw';

/** One fetch per request, shared by the page and its metadata. */
export const getCommunity = cache(async (slug: string) => {
  const api = await serverApi();
  const answer = await api.GET('/v1/communities/{slug}', { params: { path: { slug } } });
  // Null only when the API said no (404, or a refusal that must look like one).
  return foundOrThrow(answer, 'the community');
});

export const isHostRole = (role: string) => role === 'owner' || role === 'host';
