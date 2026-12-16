'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  announcementSchema,
  communityInputSchema,
  communityUpdateSchema,
  type CommunityInput,
} from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';
import { endSession } from '@/lib/end-session';

export interface Result {
  error?: string;
  fieldErrors?: Record<string, string>;
  done?: boolean;
  message?: string;
}

const ok = (message?: string): Result => ({ done: true, message });
const fail = (error: unknown): Result => ({ error: errorKey(error) });
const refreshAll = () => revalidatePath('/', 'layout');

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  return Object.fromEntries(issues.map((i) => [String(i.path[0]), i.message]));
}

// People ----------------------------------------------------------------------

export async function savePerson(username: string, metAtEventId?: string): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/people/{username}/save', {
    params: { path: { username } },
    body: metAtEventId ? { metAtEventId } : {},
  });
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

export async function unsavePerson(username: string): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/people/{username}/save', {
    params: { path: { username } },
  });
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

export async function setBlocked(username: string, blocked: boolean): Promise<Result> {
  const api = await serverApi();
  const path = { username };
  const { error, response } = blocked
    ? await api.POST('/v1/people/{username}/block', { params: { path } })
    : await api.DELETE('/v1/people/{username}/block', { params: { path } });
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

export async function setInvitesMuted(username: string, muted: boolean): Promise<Result> {
  const api = await serverApi();
  const path = { username };
  const { error, response } = muted
    ? await api.POST('/v1/people/{username}/mute-invites', { params: { path } })
    : await api.DELETE('/v1/people/{username}/mute-invites', { params: { path } });
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

// Crews -----------------------------------------------------------------------

export async function createCrew(_prev: Result, formData: FormData): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/me/crews', {
    body: { name: String(formData.get('name') ?? '') },
  });
  if (!response.ok) return fail(error);
  revalidatePath('/you/crews');
  return ok();
}

export async function deleteCrew(id: string): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/me/crews/{id}', {
    params: { path: { id } },
  });
  if (!response.ok) return fail(error);
  revalidatePath('/you/crews');
  return ok();
}

export async function setCrewMember(id: string, username: string, add: boolean): Promise<Result> {
  const api = await serverApi();
  const { error, response } = add
    ? await api.POST('/v1/me/crews/{id}/members', { params: { path: { id } }, body: { username } })
    : await api.DELETE('/v1/me/crews/{id}/members/{username}', {
        params: { path: { id, username } },
      });
  if (!response.ok) return fail(error);
  revalidatePath('/you/crews');
  return ok();
}

// Open to plans, privacy, private interests, account ---------------------------

export async function setOpenToPlans(_prev: Result, formData: FormData): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PUT('/v1/me/open-to-plans', {
    body: { text: String(formData.get('text') ?? ''), until: String(formData.get('until') ?? '') },
  });
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

export async function clearOpenToPlans(): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/me/open-to-plans');
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

export async function setPrivacy(input: {
  defaultAttendanceVisibility?: 'friends' | 'quiet' | 'public';
  quietByTagCategory?: Record<string, boolean>;
}): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PATCH('/v1/me/privacy', { body: input });
  if (!response.ok) return fail(error);
  revalidatePath('/you/settings');
  return ok('privacy.saved');
}

export async function setPrivateInterests(tagIds: string[]): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PUT('/v1/me/private-interests', {
    body: { tagIds, consent: true },
  });
  if (!response.ok) return fail(error);
  revalidatePath('/you/settings');
  return ok('privateInterests.saved');
}

export async function deletePrivateInterests(): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/me/private-interests');
  if (!response.ok) return fail(error);
  revalidatePath('/you/settings');
  return ok('privateInterests.deleted');
}

export async function setAvatar(mediaId: string | null): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PATCH('/v1/me/profile', {
    body: { avatarMediaId: mediaId },
  });
  if (!response.ok) return fail(error);
  refreshAll();
  return ok();
}

export async function deleteAccount(): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/me/delete-account', { body: { confirm: true } });
  if (!response.ok) return fail(error);
  await endSession();
  redirect('/');
}

// Events --------------------------------------------------------------------

export async function setAttendanceVisibility(
  eventId: string,
  slug: string,
  attendanceVisibility: 'friends' | 'quiet' | 'public',
): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PATCH('/v1/events/{id}/participation', {
    params: { path: { id: eventId } },
    body: { attendanceVisibility },
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/e/${slug}`);
  return ok();
}

export async function sendInvites(
  eventId: string,
  input: { usernames?: string[]; crewId?: string },
): Promise<Result & { sent?: number }> {
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/events/{id}/invites', {
    params: { path: { id: eventId } },
    body: input,
  });
  if (!data) return fail(error);
  return { done: true, sent: data.sent };
}

export async function sendFeedback(
  eventId: string,
  slug: string,
  wouldGoAgain: boolean,
): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PUT('/v1/events/{id}/feedback', {
    params: { path: { id: eventId } },
    body: { wouldGoAgain },
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/e/${slug}`);
  return ok('event.feedbackThanks');
}

// Reports -------------------------------------------------------------------

export async function sendReport(
  target: { targetType: 'user' | 'event' | 'community' | 'announcement'; targetId: string },
  _prev: Result,
  formData: FormData,
): Promise<Result> {
  const reason = String(formData.get('reason') ?? '');
  const details = String(formData.get('details') ?? '').trim();
  if (!reason) return { fieldErrors: { reason: 'report.reasonLabel' } };
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/reports', {
    body: {
      ...target,
      reason: reason as 'other',
      ...(details && { details }),
    },
  });
  if (!response.ok) return fail(error);
  return ok('report.sent');
}

export async function requestTag(_prev: Result, formData: FormData): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/tag-requests', {
    body: {
      label: String(formData.get('label') ?? ''),
      category: String(formData.get('category') ?? 'activity') as 'activity',
    },
  });
  if (!response.ok) return fail(error);
  return ok('tagRequest.sent');
}

// Communities ---------------------------------------------------------------

function readCommunity(formData: FormData) {
  return {
    name: String(formData.get('name') ?? ''),
    description: String(formData.get('description') ?? ''),
    neighbourhood: String(formData.get('neighbourhood') ?? '') || null,
    tagIds: formData.getAll('tagIds').map(String),
    joinPolicy: String(formData.get('joinPolicy') ?? 'open'),
    memberListVisibility: String(formData.get('memberListVisibility') ?? 'members'),
    chatLink: String(formData.get('chatLink') ?? '') || null,
    coverMediaId: String(formData.get('coverMediaId') ?? '') || null,
  };
}

export async function createCommunity(_prev: Result, formData: FormData): Promise<Result> {
  const parsed = communityInputSchema.safeParse(readCommunity(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/communities', {
    body: parsed.data as CommunityInput,
  });
  if (!data) return fail(error);
  redirect(`/c/${data.slug}`);
}

export async function updateCommunity(
  slug: string,
  _prev: Result,
  formData: FormData,
): Promise<Result> {
  const input: Partial<ReturnType<typeof readCommunity>> = readCommunity(formData);
  // An unchanged chat link is not sent, so a link saved before the registry check
  // survives an unrelated save (ADR 0047; review of #52).
  if ((input.chatLink ?? '') === String(formData.get('chatLinkOriginal') ?? '')) {
    delete input.chatLink;
  }
  const parsed = communityUpdateSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const { error, response } = await api.PATCH('/v1/communities/{slug}', {
    params: { path: { slug } },
    body: parsed.data,
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}`);
  redirect(`/c/${slug}`);
}

export async function followCommunity(slug: string, privateFollow: boolean): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/communities/{slug}/membership', {
    params: { path: { slug } },
    body: { privateFollow },
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}`);
  return ok();
}

export async function leaveCommunity(slug: string): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/communities/{slug}/membership', {
    params: { path: { slug } },
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}`);
  return ok();
}

export async function decideMember(
  slug: string,
  username: string,
  approve: boolean,
): Promise<Result> {
  const api = await serverApi();
  const path = { slug, username };
  const { error, response } = approve
    ? await api.POST('/v1/communities/{slug}/requests/{username}/approve', { params: { path } })
    : await api.POST('/v1/communities/{slug}/requests/{username}/decline', { params: { path } });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}/members`);
  return ok();
}

export async function setMemberRole(
  slug: string,
  username: string,
  role: 'host' | 'member',
): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.PATCH('/v1/communities/{slug}/members/{username}', {
    params: { path: { slug, username } },
    body: { role },
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}/members`);
  return ok();
}

export async function removeMember(slug: string, username: string): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.DELETE('/v1/communities/{slug}/members/{username}', {
    params: { path: { slug, username } },
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}/members`);
  return ok();
}

export async function postAnnouncement(
  slug: string,
  _prev: Result,
  formData: FormData,
): Promise<Result> {
  const parsed = announcementSchema.safeParse({ body: formData.get('body') });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error.issues) };
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/communities/{slug}/announcements', {
    params: { path: { slug } },
    body: parsed.data,
  });
  if (!response.ok) return fail(error);
  revalidatePath(`/c/${slug}`);
  return ok();
}

export async function deleteAnnouncement(slug: string, id: string): Promise<Result> {
  const api = await serverApi();
  await api.DELETE('/v1/communities/{slug}/announcements/{id}', { params: { path: { slug, id } } });
  revalidatePath(`/c/${slug}`);
  return ok();
}

// Moderation (11.6) ---------------------------------------------------------

export async function moderate(
  reportId: string,
  action: 'dismiss' | 'warn' | 'remove_content' | 'suspend' | 'restore',
  reason: string,
): Promise<Result> {
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/admin/reports/{id}/actions', {
    params: { path: { id: reportId } },
    body: { action, reason },
  });
  if (!response.ok) return fail(error);
  revalidatePath('/admin');
  return ok('admin.done');
}

export async function setUserSuspended(
  userId: string,
  suspend: boolean,
  reason: string,
): Promise<Result> {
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
 * Audited user lookup (11.6). A server action rather than a ?q= link, so the
 * email searched for never lands in a URL, browser history or access logs.
 */
export async function lookupUser(
  _prev: Result & { users?: import('@outpost/api-client').Schemas['AdminUserDto'][] },
  formData: FormData,
): Promise<Result & { users?: import('@outpost/api-client').Schemas['AdminUserDto'][] }> {
  const q = String(formData.get('q') ?? '').trim();
  if (!q) return {};
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/admin/users', { params: { query: { q } } });
  if (!data) return fail(error);
  return { done: true, users: data };
}
