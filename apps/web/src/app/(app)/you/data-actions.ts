'use server';

import { revalidatePath } from 'next/cache';
import { errorKey, serverApi } from '@/lib/api';

const PAGE = '/you/settings/your-data';

/** Screen 9.10: ask for a copy (ADR 0051). */
export async function requestDataExport(includeAddresses: boolean): Promise<{ error?: string }> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/me/data-export', { body: { includeAddresses } });
  revalidatePath(PAGE);
  return error ? { error: errorKey(error) } : {};
}

/**
 * A link to one file of the person's ready copy, valid for 60 seconds. Returned to the
 * client, which goes to it at once and keeps it nowhere: no redirect from here (CSP
 * form-action), no logging, no state. The file is sent as an attachment, so the browser
 * downloads it without opening a page at that address.
 */
export async function dataExportLink(
  format: 'html' | 'json',
): Promise<{ error: string } | { url: string }> {
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/me/data-export/download', { body: { format } });
  if (!data) {
    revalidatePath(PAGE);
    return { error: errorKey(error) };
  }
  return { url: data.url };
}

export async function deleteDataExport(): Promise<{ error?: string }> {
  const api = await serverApi();
  const { error } = await api.DELETE('/v1/me/data-export');
  revalidatePath(PAGE);
  return error ? { error: errorKey(error) } : {};
}
