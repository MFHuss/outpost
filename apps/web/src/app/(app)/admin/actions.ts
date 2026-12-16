'use server';

import { revalidatePath } from 'next/cache';
import type { Schemas } from '@outpost/api-client';
import { errorKey, serverApi } from '@/lib/api';
import { STAFF_LOCKED, staffConsoleIsOpen } from '@/lib/staff-guard';

// Staff console actions (screen 11.6). Only the admin page imports this file,
// and each action still checks that the console is unlocked itself (ADR 0054):
// the proxy locks by URL path, and an action can be posted to any page that
// has it. The API checks roles and sign-in age again on every call.

export interface Result {
  error?: string;
  done?: boolean;
  message?: string;
}

type LookupResult = Result & { users?: Schemas['AdminUserDto'][] };

const ok = (message?: string): Result => ({ done: true, message });
const fail = (error: unknown): Result => ({ error: errorKey(error) });
const locked = (): Result => ({ error: STAFF_LOCKED });

export async function moderate(
  reportId: string,
  action: 'dismiss' | 'warn' | 'remove_content' | 'suspend' | 'restore',
  reason: string,
  /** Recap photos (ADR 0050): one photo of a report that covers several, and the abuse confirm. */
  opts: { recapId?: string; confirmAbuse?: boolean } = {},
): Promise<Result> {
  if (!(await staffConsoleIsOpen())) return locked();
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/admin/reports/{id}/actions', {
    params: { path: { id: reportId } },
    body: {
      action,
      reason,
      ...(opts.recapId && { recapId: opts.recapId }),
      ...(opts.confirmAbuse && { confirmAbuse: true }),
    },
  });
  if (!response.ok) return fail(error);
  revalidatePath('/admin');
  return ok('admin.done');
}

/**
 * A reported photo, on request ("Show photo"), audited by the API as
 * admin.recap_viewed. The link lasts 15 minutes and is only handed to the page.
 */
export async function staffRecapPhoto(recapId: string): Promise<Result & { url?: string }> {
  if (!(await staffConsoleIsOpen())) return locked();
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/admin/recaps/{id}/photo', {
    params: { path: { id: recapId } },
  });
  if (!data) return fail(error);
  return { done: true, url: data.url };
}

export async function setUserSuspended(
  userId: string,
  suspend: boolean,
  reason: string,
): Promise<Result> {
  if (!(await staffConsoleIsOpen())) return locked();
  const api = await serverApi();
  const path = { id: userId };
  const { error, response } = suspend
    ? await api.POST('/v1/admin/users/{id}/suspend', { params: { path }, body: { reason } })
    : await api.POST('/v1/admin/users/{id}/restore', { params: { path }, body: { reason } });
  if (!response.ok) return fail(error);
  revalidatePath('/admin');
  return ok('admin.done');
}

export async function decideTagRequest(id: string, approve: boolean): Promise<Result> {
  if (!(await staffConsoleIsOpen())) return locked();
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/admin/tag-requests/{id}', {
    params: { path: { id } },
    body: { approve },
  });
  if (!response.ok) return fail(error);
  revalidatePath('/admin');
  return ok('admin.done');
}

/**
 * Audited user lookup. A server action rather than a ?q= link, so the email
 * searched for never lands in a URL, browser history or access logs.
 */
export async function lookupUser(_prev: LookupResult, formData: FormData): Promise<LookupResult> {
  if (!(await staffConsoleIsOpen())) return locked();
  const q = String(formData.get('q') ?? '').trim();
  if (!q) return {};
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/admin/users', { params: { query: { q } } });
  if (!data) return fail(error);
  return { done: true, users: data };
}
