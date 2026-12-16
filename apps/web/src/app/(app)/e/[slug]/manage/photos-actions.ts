'use server';

import { revalidatePath } from 'next/cache';
import { errorKey, serverApi } from '@/lib/api';

/** Turns guest photos on or off for an event (hosts and co-hosts; the API checks). */
export async function setPhotosAllowed(
  eventId: string,
  slug: string,
  allowed: boolean,
): Promise<{ error?: string; allowed?: boolean }> {
  const api = await serverApi();
  const { data, error } = await api.PUT('/v1/events/{id}/photos', {
    params: { path: { id: eventId } },
    body: { allowed },
  });
  if (!data) return { error: errorKey(error) };
  revalidatePath(`/e/${slug}`);
  return { allowed: data.photos.allowed ?? allowed };
}
