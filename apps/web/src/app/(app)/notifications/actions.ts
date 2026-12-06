'use server';

import { revalidatePath } from 'next/cache';
import { serverApi } from '@/lib/api';

export async function markAllRead(): Promise<void> {
  const api = await serverApi();
  await api.POST('/v1/notifications/read', { body: {} });
  revalidatePath('/', 'layout');
}
