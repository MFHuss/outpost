// Payments queries and mutations (screens 4.2, 4.6 to 4.9, 9.4, 9.6). Plain
// TanStack Query over the typed client, like queries.ts. Nothing here invents an
// amount, a card or a state: every value comes from the API.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from './api';
import { config } from './config';
import { cardMode } from './paid-state';
import { keys } from './queries';
import { useSessionStatus } from './session';

export type FakeCard = 'visa' | 'declined' | 'insufficient_funds' | 'authentication_required';
export const FAKE_CARDS: FakeCard[] = [
  'visa',
  'declined',
  'insufficient_funds',
  'authentication_required',
];

export const payKeys = {
  config: ['payments', 'config'] as const,
  cards: ['payments', 'cards'] as const,
  mine: (eventId: string) => ['payments', 'mine', eventId] as const,
  preview: (eventId: string) => ['payments', 'preview', eventId] as const,
  account: ['payments', 'account'] as const,
  payouts: ['payments', 'payouts'] as const,
};

const useSignedIn = () => useSessionStatus() === 'signedIn';

export function usePaymentsConfig() {
  const enabled = useSignedIn();
  return useQuery({
    queryKey: payKeys.config,
    queryFn: () => unwrap(api.GET('/v1/payments/config')),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** How cards are entered, from the API's provider and this build's key. Undefined while loading. */
export function useCardMode() {
  const query = usePaymentsConfig();
  return {
    query,
    mode: query.data ? cardMode(query.data, config.stripePublishableKey) : undefined,
  };
}

export function useCards(enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: payKeys.cards,
    queryFn: () => unwrap(api.GET('/v1/me/payment-methods')),
    enabled: signedIn && enabled,
  });
}

/** Where this person's money and spot stand for a paid event (4.2, 4.6 to 4.9). */
export function useMyPayment(eventId: string, enabled: boolean) {
  return useQuery({
    queryKey: payKeys.mine(eventId),
    queryFn: () =>
      unwrap(api.GET('/v1/events/{id}/payment/me', { params: { path: { id: eventId } } })),
    enabled,
  });
}

/** What leaving would give back (4.9). Only asked for when the person is in. */
export function useCancelPreview(eventId: string, enabled: boolean) {
  return useQuery({
    queryKey: payKeys.preview(eventId),
    queryFn: () =>
      unwrap(
        api.GET('/v1/events/{id}/payment/cancel-preview', { params: { path: { id: eventId } } }),
      ),
    enabled,
  });
}

/** Everything a payment change can alter: this event's panel, plans, explore, cards. */
function useRefreshPaid(eventId: string, slug: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.event(slug) }),
      qc.invalidateQueries({ queryKey: payKeys.mine(eventId) }),
      qc.invalidateQueries({ queryKey: payKeys.preview(eventId) }),
      qc.invalidateQueries({ queryKey: payKeys.cards }),
      qc.invalidateQueries({ queryKey: keys.plans }),
      qc.invalidateQueries({ queryKey: ['explore'] }),
      qc.invalidateQueries({ queryKey: keys.unread }),
    ]);
}

/** Commit, fix a card, finish 3-D Secure, or give the spot up. */
export function usePaidActions(eventId: string, slug: string) {
  const refresh = useRefreshPaid(eventId, slug);
  // The API's join body takes `paymentMethodId` (validation's joinEventSchema), but the
  // OpenAPI document's JoinEventDto leaves it out. The web passes it the same way.
  const commit = useMutation({
    mutationFn: (v: { paymentMethodId?: string; invite?: string }) =>
      unwrap(
        api.POST('/v1/events/{id}/participation', {
          params: { path: { id: eventId } },
          body: v as { invite?: string },
        }),
      ),
    onSettled: refresh,
  });
  const fix = useMutation({
    mutationFn: (paymentMethodId: string) =>
      unwrap(
        api.POST('/v1/events/{id}/payment/fix', {
          params: { path: { id: eventId } },
          body: { paymentMethodId },
        }),
      ),
    onSettled: refresh,
  });
  const giveUp = useMutation({
    mutationFn: () =>
      unwrap(api.DELETE('/v1/events/{id}/participation', { params: { path: { id: eventId } } })),
    onSettled: refresh,
  });
  const readOutcome = useMutation({
    mutationFn: (paymentId: string) =>
      unwrap(api.POST('/v1/payments/{id}/refresh', { params: { path: { id: paymentId } } })),
    onSettled: refresh,
  });
  const fakeComplete = useMutation({
    mutationFn: (paymentId: string) =>
      unwrap(
        api.POST('/v1/payments/{id}/fake/complete-action', { params: { path: { id: paymentId } } }),
      ),
    onSettled: refresh,
  });
  return { commit, fix, giveUp, readOutcome, fakeComplete };
}

/** Saved cards (9.4): start a setup, then keep the confirmed card, make default, remove. */
export function useCardActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: payKeys.cards });
  const startSetup = useMutation({
    mutationFn: () => unwrap(api.POST('/v1/me/payment-methods/setup')),
  });
  const fakeConfirm = useMutation({
    mutationFn: (v: { setupIntentId: string; card: FakeCard }) =>
      unwrap(api.POST('/v1/payments/fake/confirm-setup', { body: v })),
  });
  const save = useMutation({
    mutationFn: (setupIntentId: string) =>
      unwrap(api.POST('/v1/me/payment-methods', { body: { setupIntentId } })),
    onSettled: refresh,
  });
  const makeDefault = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.POST('/v1/me/payment-methods/{id}/default', { params: { path: { id } } })),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      unwrap(api.DELETE('/v1/me/payment-methods/{id}', { params: { path: { id } } })),
    onSettled: refresh,
  });
  return { startSetup, fakeConfirm, save, makeDefault, remove };
}

/** Screen 9.6: the host's payout account. */
export function usePayoutAccount(enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: payKeys.account,
    queryFn: () => unwrap(api.GET('/v1/me/payout-account')),
    enabled: signedIn && enabled,
  });
}

export function usePayouts(enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: payKeys.payouts,
    queryFn: () => unwrap(api.GET('/v1/me/payouts')),
    enabled: signedIn && enabled,
  });
}

export function useRefreshPayoutAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST('/v1/me/payout-account/refresh')),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: payKeys.account }),
        qc.invalidateQueries({ queryKey: payKeys.payouts }),
      ]),
  });
}
