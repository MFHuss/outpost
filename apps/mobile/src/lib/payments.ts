// Payments queries and mutations (screens 4.2, 4.6 to 4.9, 9.4, 9.6). Plain
// TanStack Query over the typed client, like queries.ts. Nothing here invents an
// amount, a card or a state: every value comes from the API.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Schemas } from '@outpost/api-client';
import { api, unwrap } from './api';
import { config } from './config';
import {
  alreadyLeft,
  cardMode,
  expectedLeave,
  joinChanged,
  leaveChanged,
  withLeaveChanged,
  type Preview as ShownPreview,
  type ShownJoin,
  type ShownLeave,
} from './paid-state';
import { refreshEventChanged } from './queries';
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

export function usePaymentsConfig(wanted = true) {
  const enabled = useSignedIn() && wanted;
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

/**
 * This guest's place and money on a plan, for what the page says around the panel. The same
 * answer as the panel's own. `mine` is null on a free plan, for a host, for a visitor and while
 * it can't be read; `reading` is true while a newer answer is on its way.
 */
export function usePaidStanding(event?: Schemas['EventDetailDto']) {
  const guest = useSignedIn() && !!event?.price && event.viewer.role !== 'host';
  const config = usePaymentsConfig(guest);
  const configured = guest && !!config.data?.enabled && config.data.provider !== 'none';
  const mine = useMyPayment(event?.id ?? '', configured);
  return {
    mine: (configured && mine.data) || null,
    reading: (guest && config.isFetching) || mine.isFetching,
  };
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

/**
 * Everything a payment change can alter: this event's panel (spot, hold, waitlist
 * offer, cancel preview), cards, and every list that shows the event. Also what a
 * pull to refresh on a paid event page reloads.
 */
export function refreshPaidEvent(
  qc: ReturnType<typeof useQueryClient>,
  eventId: string,
  slug: string,
) {
  return Promise.all([
    refreshEventChanged(qc, slug),
    qc.invalidateQueries({ queryKey: payKeys.mine(eventId) }),
    qc.invalidateQueries({ queryKey: payKeys.preview(eventId) }),
    qc.invalidateQueries({ queryKey: payKeys.cards }),
  ]);
}

function useRefreshPaid(eventId: string, slug: string) {
  const qc = useQueryClient();
  return () => refreshPaidEvent(qc, eventId, slug);
}

/** Commit, fix a card, finish 3-D Secure, or give the spot up. */
export function usePaidActions(eventId: string, slug: string) {
  const qc = useQueryClient();
  const refresh = useRefreshPaid(eventId, slug);
  /**
   * `shown` is what the button said. The API refuses the join (409 `join_changed`, nothing
   * charged) when that is no longer true; that comes back as `changed`, not as an error.
   */
  const commit = useMutation({
    mutationFn: async (v: { paymentMethodId?: string; invite?: string; shown: ShownJoin }) => {
      const res = await api.POST('/v1/events/{id}/participation', {
        params: { path: { id: eventId } },
        body: {
          paymentMethodId: v.paymentMethodId,
          invite: v.invite,
          expectWaitlist: v.shown.waitlist,
          expectedAmountCents: v.shown.amountCents,
        },
      });
      const changed = joinChanged(res.error);
      if (changed) return { changed };
      return unwrap(Promise.resolve(res));
    },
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
  /**
   * `shown` is what the leave sheet said (the cancel preview). The API refuses the leave (409
   * `leave_changed`, nothing changed) when leaving now does something else; the figures it sends
   * become the sheet's, and that comes back as `leaveChanged`, not as an error. Leaving the
   * waitlist sends none.
   */
  const giveUp = useMutation({
    mutationFn: async (shown?: ShownLeave) => {
      const res = await api.DELETE('/v1/events/{id}/participation', {
        params: { path: { id: eventId }, query: shown && expectedLeave(shown) },
      });
      const changed = leaveChanged(res.error);
      if (changed) {
        qc.setQueryData(payKeys.preview(eventId), (old: ShownPreview | undefined) =>
          withLeaveChanged(old, changed),
        );
        return { leaveChanged: changed };
      }
      // A press whose answer was lost already gave the spot up: read again as after a leave.
      if (alreadyLeft(res.error)) return {};
      return unwrap(Promise.resolve(res));
    },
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

/**
 * One event's payouts (the manage screen). The API filters them, so the 100-row cap on the
 * whole history cannot hide this event's. Always the viewer's own: empty for a co-host.
 */
export function useEventPayouts(eventId: string, enabled = true) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: [...payKeys.payouts, eventId],
    queryFn: () => unwrap(api.GET('/v1/me/payouts', { params: { query: { eventId } } })),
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
