'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { eventChatLinkSchema, joinEventSchema, joinsInOneStep } from '@outpost/validation';
import { errorKey, serverApi } from '@/lib/api';
import { joinedPath } from '@/lib/joined-path';
import { goAndComeBack, leaveIfSignedOut } from '@/lib/next-path';
import { cancelChanged, shownImpact } from '@/lib/paid-state';
import { eventReturnPath } from '@/lib/session';
import { keptDates, parseSeriesForm, type SeriesInitial } from './series-form';

export interface ActionState {
  error?: string;
  done?: boolean;
  /** The chat link as the server stored it (setChatLink), which may differ from what was typed. */
  chatLink?: string | null;
  /** Who the server says set that link (setChatLink); null when none is recorded. */
  chatLinkSetBy?: { displayName: string } | null;
  /** A series edit: dates that kept their old time, or their old arrival note (keptDates). */
  keptTime?: string[];
  keptNote?: string[];
  /** A refused paid cancel (409 `cancel_changed`): the refunds cancelling gives now. */
  cancelImpact?: { refunded: number; refundCents: number; released: number };
}

const refresh = (slug: string) => {
  revalidatePath(`/e/${slug}`);
  revalidatePath(`/e/${slug}/manage`);
};

/** "Count me in" or "Send request" (screens 4.1 and 4.4). */
export async function joinEvent(
  ids: { eventId: string; slug: string; invite?: string },
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = joinEventSchema.safeParse({
    note: (formData.get('note') as string | null) || undefined,
    invite: ids.invite,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'errors.generic' };
  const api = await serverApi();
  const { data, error, response } = await api.POST('/v1/events/{id}/participation', {
    params: { path: { id: ids.eventId } },
    body: parsed.data,
  });
  // Back to this event afterwards, invite token included, or an invite-only event is a 404.
  await leaveIfSignedOut(response.status, error, eventReturnPath(ids.slug, ids.invite));
  if (error) return { error: errorKey(error) };
  refresh(ids.slug);
  // Going: the page after joining (screen 4.5). A request stays on the event page.
  if (data?.status === 'going') redirect(joinedPath(ids.slug));
  return { done: true };
}

/**
 * "I'm in too" on Home: joins, and always leaves Home. It ends on the page after joining, or on
 * the event page, which says why not (`?join=no` when it takes a sentence of its own).
 */
export async function joinFromHome(ids: { eventId: string; slug: string }): Promise<void> {
  const plan = `/e/${ids.slug}`;
  let refused = true;
  try {
    const api = await serverApi();
    const { data: event } = await api.GET('/v1/events/by-slug/{slug}', {
      params: { path: { slug: ids.slug } },
    });
    // Home may have been open for a while. A plan that now costs money, or asks the host first,
    // is never joined by a button that said neither.
    if (event && !joinsInOneStep(event, new Date())) {
      refused = event.viewer.participationStatus !== 'going';
    } else if (event) {
      await joinEvent(ids, {}, new FormData());
    }
  } catch (e) {
    // The redirects of joinEvent. Anything else has no known answer: the event page reads it.
    unstable_rethrow(e);
  }
  redirect(refused ? `${plan}?join=no#join` : joinedPath(ids.slug));
}

/**
 * Someone signed in who stopped partway through onboarding (screens 1.3 to 1.5): finish it,
 * then come back to this event.
 */
export async function finishSetup(ids: { slug: string; invite?: string }) {
  await goAndComeBack('/onboarding', eventReturnPath(ids.slug, ids.invite));
}

export async function leaveEvent(ids: { eventId: string; slug: string }): Promise<ActionState> {
  const api = await serverApi();
  const { error } = await api.DELETE('/v1/events/{id}/participation', {
    params: { path: { id: ids.eventId } },
  });
  if (error) return { error: errorKey(error) };
  refresh(ids.slug);
  return { done: true };
}

export async function decideRequest(
  ids: { eventId: string; slug: string; participationId: string },
  approve: boolean,
): Promise<ActionState> {
  const api = await serverApi();
  const path = { id: ids.eventId, participationId: ids.participationId };
  const { error } = approve
    ? await api.POST('/v1/events/{id}/requests/{participationId}/approve', { params: { path } })
    : await api.POST('/v1/events/{id}/requests/{participationId}/decline', { params: { path } });
  if (error) return { error: errorKey(error) };
  refresh(ids.slug);
  return { done: true };
}

export async function publishEvent(ids: { eventId: string; slug: string }): Promise<ActionState> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/events/{id}/publish', {
    params: { path: { id: ids.eventId } },
  });
  if (error) return { error: errorKey(error) };
  refresh(ids.slug);
  redirect(`/e/${ids.slug}/manage?published=1`);
}

export async function cancelEvent(
  ids: { eventId: string; slug: string; isDraft: boolean },
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const reason = ((formData.get('reason') as string | null) ?? '').trim().slice(0, 500);
  const api = await serverApi();
  const { error, response } = await api.POST('/v1/events/{id}/cancel', {
    params: { path: { id: ids.eventId } },
    // Paid events: the refunds the sheet showed, so the API refuses a cancel that would give others.
    body: { ...(reason ? { reason } : {}), ...shownImpact(formData) },
  });
  // Cancelling a draft deletes it.
  if (ids.isDraft && response.status === 404) redirect('/plans?tab=hosting');
  const changed = cancelChanged(error);
  if (changed) return { error: 'pay.cancelImpactChanged', cancelImpact: changed };
  if (error) return { error: errorKey(error) };
  refresh(ids.slug);
  redirect(`/e/${ids.slug}`);
}

/** ADR 0047: the host attaches, changes or removes the after-event group chat link. */
export async function setChatLink(
  ids: { eventId: string; slug: string },
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = eventChatLinkSchema.safeParse({
    chatLink: formData.get('intent') === 'remove' ? null : String(formData.get('chatLink') ?? ''),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'errors.generic' };
  const api = await serverApi();
  const { data, error } = await api.PUT('/v1/events/{id}/chat-link', {
    params: { path: { id: ids.eventId } },
    body: { chatLink: parsed.data.chatLink ?? null },
  });
  if (error) return { error: errorKey(error) };
  refresh(ids.slug);
  // The server may tidy the link (WhatsApp's query string is dropped), so show what it kept.
  // And who it says set it: re-saving the same link keeps the first setter.
  const setBy = data?.chatLinkSetBy;
  return {
    done: true,
    chatLink: data?.chatLink ?? null,
    chatLinkSetBy: setBy ? { displayName: setBy.displayName } : null,
  };
}

export async function rotateInviteLink(ids: { eventId: string; slug: string }): Promise<void> {
  const api = await serverApi();
  await api.POST('/v1/events/{id}/invite-link', { params: { path: { id: ids.eventId } } });
  refresh(ids.slug);
}

export async function setSeriesPaused(
  ids: { seriesId: string; slug: string },
  paused: boolean,
): Promise<void> {
  const api = await serverApi();
  const path = { id: ids.seriesId };
  if (paused) await api.POST('/v1/series/{id}/pause', { params: { path } });
  else await api.POST('/v1/series/{id}/resume', { params: { path } });
  refresh(ids.slug);
}

/** Screen 5.12: change the time, length, title, texts, venue, spots or tags of every upcoming date. */
export async function updateSeries(
  ids: { seriesId: string; slug: string; initial: SeriesInitial },
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = parseSeriesForm(formData, ids.initial);
  if (!parsed.ok) return { error: parsed.error };
  if (parsed.empty) return { error: 'manage.seriesNoChange' };
  const api = await serverApi();
  const { data, error, response } = await api.PATCH('/v1/series/{id}', {
    params: { path: { id: ids.seriesId } },
    body: parsed.body,
  });
  if (!response.ok || !data) return { error: errorKey(error) };
  refresh(ids.slug);
  return {
    done: true,
    keptTime: keptDates(data, data.startTimeKept),
    keptNote: keptDates(data, data.arrivalNoteKept),
  };
}
