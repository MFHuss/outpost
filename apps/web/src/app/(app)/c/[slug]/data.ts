import 'server-only';
import { cache } from 'react';
import { serverApi } from '@/lib/api';

/** One fetch per request, shared by the page and its metadata. */
export const getCommunity = cache(async (slug: string) => {
  const api = await serverApi();
  const { data } = await api.GET('/v1/communities/{slug}', { params: { path: { slug } } });
  return data ?? null;
});

export const isHostRole = (role: string) => role === 'owner' || role === 'host';
