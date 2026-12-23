'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Schemas } from '@outpost/api-client';
import { errorKey, serverApi } from '@/lib/api';
import { env } from '@/lib/env';
import {
  alreadyLeft,
  expectedLeave,
  leaveChanged,
  type JoinChanged,
  type ShownJoin,
  type ShownLeave,
} from '@/lib/paid-state';
import { joinedPath } from '@/lib/joined-path';
import { leaveIfSignedOut } from '@/lib/next-path';
import { eventReturnPath } from '@/lib/session';

export interface CardResult {
  error?: string;
  done?: boolean;
  /** The card that was just saved. */
  cardId?: string;
  /** The same card as the API lists it, so a page can show and choose it before it reloads. */
  card?: Schemas['CardDto'];
}

export type FakeCard = 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';

/** Step 1 of saving a card: a SetupIntent for Stripe.js (or the fake provider) to confirm. */
export async function startCardSetup(): Promise<
  { error: string } | { setupIntentId: string; clientSecret: string; provider: 'stripe' | 'fake' }
> {
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/me/payment-methods/setup');
  if (!data) return { error: errorKey(error) };
  return data;
}

/** Local and CI only: stands in for Stripe.js confirming the card. */
export async function fakeConfirmSetup(setupIntentId: string, card: FakeCard): Promise<CardResult> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/payments/fake/confirm-setup', {
    body: { setupIntentId, card },
  });
  return error ? { error: errorKey(error) } : { done: true };
}

/** Step 2: keep the confirmed card (screen 9.4). */
export async function saveCard(setupIntentId: string): Promise<CardResult> {
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/me/payment-methods', { body: { setupIntentId } });
  if (!data) return { error: errorKey(error) };
  revalidatePath('/you/settings/payment-methods');
  return { done: true, cardId: data.id, card: data };
}

export async function makeDefaultCard(id: string): Promise<CardResult> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/me/payment-methods/{id}/default', {
    params: { path: { id } },
  });
  if (error) return { error: errorKey(error) };
  revalidatePath('/you/settings/payment-methods');
  return { done: true };
}

export async function removeCard(id: string): Promise<CardResult> {
  const api = await serverApi();
  const { error } = await api.DELETE('/v1/me/payment-methods/{id}', { params: { path: { id } } });
  if (error) return { error: errorKey(error) };
  revalidatePath('/you/settings/payment-methods');
  return { done: true };
}

export interface CommitResult {
  error?: string;
  done?: boolean;
  /** 3-D Secure to finish in the browser (screen 4.2). */
  action?: { paymentId: string; clientSecret: string };
  /**
   * What the button showed was no longer true (the API's 409 `join_changed`): nothing was
   * charged, the page is read again, and the person is asked again.
   */
  changed?: JoinChanged;
}

/**
 * Screen 4.2: commit to a paid event with a saved card, or take a waitlist offer (4.8). `shown`
 * is what the button said (waitlist or not, and the amount): the API refuses the join if that
 * is no longer true, in the same transaction that would take the spot, so the card is never
 * charged for something the button did not say.
 */
export async function commitPaid(
  ids: { eventId: string; slug: string; invite?: string },
  paymentMethodId: string | undefined,
  shown: ShownJoin,
): Promise<CommitResult> {
  const api = await serverApi();
  const { data, error, response } = await api.POST('/v1/events/{id}/participation', {
    params: { path: { id: ids.eventId } },
    body: {
      invite: ids.invite,
      paymentMethodId,
      expectWaitlist: shown.waitlist,
      expectedAmountCents: shown.amountCents,
    },
  });
  // Back to this event afterwards, invite token included, or an invite-only event is a 404.
  await leaveIfSignedOut(response.status, error, eventReturnPath(ids.slug, ids.invite));
  revalidatePath(`/e/${ids.slug}`);
  const changed = joinChanged(error);
  if (changed) return { changed };
  if (!data) return { error: errorKey(error) };
  // Going, with nothing to finish at the bank: the page after joining (screen 4.5).
  if (data.status === 'going' && !data.action) redirect(joinedPath(ids.slug));
  return { done: true, action: data.action };
}

function joinChanged(error: unknown): JoinChanged | null {
  const e = error as Partial<Schemas['JoinChangedDto']> | undefined;
  return e?.code === 'join_changed' &&
    typeof e.waitlist === 'boolean' &&
    typeof e.amountCents === 'number'
    ? { waitlist: e.waitlist, amountCents: e.amountCents }
    : null;
}

/** Screen 4.9: what giving up the spot gives back right now, read again when the sheet opens. */
export async function getCancelPreview(
  eventId: string,
): Promise<{ error: string } | { preview: Schemas['CancelPreviewDto'] }> {
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/events/{id}/payment/cancel-preview', {
    params: { path: { id: eventId } },
  });
  return data ? { preview: data } : { error: errorKey(error) };
}

/** Screen 4.7: try the hold again with another card. */
export async function fixCard(
  ids: { eventId: string; slug: string },
  paymentMethodId: string,
): Promise<CommitResult> {
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/events/{id}/payment/fix', {
    params: { path: { id: ids.eventId } },
    body: { paymentMethodId },
  });
  revalidatePath(`/e/${ids.slug}`);
  if (!data) return { error: errorKey(error) };
  return { done: true, action: data.action };
}

/** After 3-D Secure: ask the API to read the payment's outcome again. */
export async function refreshPayment(slug: string, paymentId: string): Promise<CommitResult> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/payments/{id}/refresh', {
    params: { path: { id: paymentId } },
  });
  revalidatePath(`/e/${slug}`);
  return error ? { error: errorKey(error) } : { done: true };
}

/** Local and CI only: stands in for the bank's 3-D Secure page. */
export async function fakeCompleteAction(slug: string, paymentId: string): Promise<CommitResult> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/payments/{id}/fake/complete-action', {
    params: { path: { id: paymentId } },
  });
  revalidatePath(`/e/${slug}`);
  return error ? { error: errorKey(error) } : { done: true };
}

/** Screen 5.11: what cancelling the event now does to people's money, read when the sheet opens. */
export async function getCancelImpact(
  eventId: string,
): Promise<{ error: string } | { impact: Schemas['CancelImpactDto'] }> {
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/events/{id}/payment/cancel-impact', {
    params: { path: { id: eventId } },
  });
  return data ? { impact: data } : { error: errorKey(error) };
}

export interface LeaveResult {
  error?: string;
  done?: boolean;
  /**
   * Leaving no longer does what the sheet showed (the API's 409 `leave_changed`): nothing
   * changed, and this is what leaving does now, to show before asking again.
   */
  leaveChanged?: Schemas['LeaveChangedDto'];
}

/**
 * Screen 4.9 and leaving the waitlist: give up the spot. `shown` is what the leave sheet said
 * (the cancel preview); the API refuses the leave, in the transaction that would give the spot
 * up, when leaving now would charge or give back something else.
 */
export async function giveUpSpot(
  ids: { eventId: string; slug: string },
  shown?: ShownLeave,
): Promise<LeaveResult> {
  const api = await serverApi();
  const { error } = await api.DELETE('/v1/events/{id}/participation', {
    params: { path: { id: ids.eventId }, query: shown && expectedLeave(shown) },
  });
  revalidatePath(`/e/${ids.slug}`);
  const changed = leaveChanged(error);
  if (changed) return { leaveChanged: changed };
  // A press whose answer was lost already gave the spot up: the page is read again as after it.
  if (alreadyLeft(error)) return { done: true };
  return error ? { error: errorKey(error) } : { done: true };
}

/** Screen 9.6: start or continue Stripe's hosted onboarding. */
export async function startPayoutOnboarding(): Promise<{ error?: string }> {
  const api = await serverApi();
  const { data, error } = await api.POST('/v1/me/payout-account/onboarding');
  if (!data) return { error: errorKey(error) };
  // Stripe's hosted page (https), or our own page when the fake provider is on.
  const url = URL.canParse(data.url) ? new URL(data.url) : null;
  const ours = url?.origin === new URL(env().APP_URL).origin;
  if (!url || (url.protocol !== 'https:' && !ours)) return { error: 'errors.generic' };
  redirect(url.toString());
}

export async function refreshPayoutAccount(): Promise<{ error?: string; done?: boolean }> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/me/payout-account/refresh');
  revalidatePath('/you/settings/payouts');
  return error ? { error: errorKey(error) } : { done: true };
}

/** Local and CI only: stands in for finishing Stripe's onboarding. */
export async function fakeCompleteOnboarding(): Promise<{ error?: string; done?: boolean }> {
  const api = await serverApi();
  const { error } = await api.POST('/v1/payments/fake/complete-onboarding');
  revalidatePath('/you/settings/payouts');
  return error ? { error: errorKey(error) } : { done: true };
}
