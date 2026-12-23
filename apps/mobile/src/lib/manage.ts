// Queries and actions for the manage screen (5.8, 5.9, 5.11). The rules are in manage-state.ts
// and join-requests.ts.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Schemas } from '@outpost/api-client';
import { api, errorCode, unwrap } from './api';
import { requestGone, withoutRequest } from './join-requests';
import { cancelChanged } from './paid-state';
import { payKeys } from './payments';
import { refreshEventChanged } from './queries';
import { useSessionStatus } from './session';

export const manageKeys = {
  manage: (eventId: string) => ['manage', eventId] as const,
  impact: (eventId: string) => ['manage', eventId, 'cancel-impact'] as const,
};

/** Who is going and the requests waiting, for the event's hosts and co-hosts. */
export function useManage(eventId: string | undefined, enabled: boolean) {
  const signedIn = useSessionStatus() === 'signedIn';
  return useQuery({
    queryKey: manageKeys.manage(eventId ?? ''),
    queryFn: () =>
      unwrap(api.GET('/v1/events/{id}/manage', { params: { path: { id: eventId ?? '' } } })),
    enabled: signedIn && !!eventId && enabled,
  });
}

/**
 * Approve or decline a request to join (5.9), as host or co-host. A settled request leaves the
 * loaded list at once, also when the API says someone else settled it. Then everything is read
 * again: spots, who is going, and requests that came in meanwhile.
 */
export function useDecideRequest(eventId: string, slug: string) {
  const qc = useQueryClient();
  const drop = async (participationId: string) => {
    const queryKey = manageKeys.manage(eventId);
    // A read already on its way would put the settled request back.
    await qc.cancelQueries({ queryKey, exact: true });
    qc.setQueryData<Schemas['ManageEventDto']>(
      queryKey,
      (old) => old && withoutRequest(old, participationId),
    );
  };
  return useMutation({
    mutationFn: (v: { participationId: string; approve: boolean }) => {
      const params = { path: { id: eventId, participationId: v.participationId } };
      return unwrap(
        v.approve
          ? api.POST('/v1/events/{id}/requests/{participationId}/approve', { params })
          : api.POST('/v1/events/{id}/requests/{participationId}/decline', { params }),
      );
    },
    onSuccess: (_, v) => drop(v.participationId),
    onError: async (e, v) => {
      if (requestGone(errorCode(e))) await drop(v.participationId);
    },
    onSettled: () => void refreshManaged(qc, eventId, slug),
  });
}

/**
 * Publishes a draft from the manage screen, where a create whose publish failed or got no
 * answer leaves the host. Read again either way: it may have gone through the first time.
 */
export function usePublishDraft(eventId: string, slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      unwrap(api.POST('/v1/events/{id}/publish', { params: { path: { id: eventId } } })),
    onSettled: () => refreshManaged(qc, eventId, slug),
  });
}

/** What cancelling does to people's money (5.11). The event's own host only; others get 403. */
export function useCancelImpact(eventId: string | undefined, enabled: boolean) {
  return useQuery(cancelImpactQuery(eventId, enabled));
}

/** useCancelImpact's options, apart so a test can open and close the card on a real cache. */
export function cancelImpactQuery(eventId: string | undefined, enabled: boolean) {
  return {
    queryKey: manageKeys.impact(eventId ?? ''),
    queryFn: () =>
      unwrap(
        api.GET('/v1/events/{id}/payment/cancel-impact', {
          params: { path: { id: eventId ?? '' } },
        }),
      ),
    enabled: !!eventId && enabled,
    // The numbers move as people join and leave; never show an old figure above the button.
    gcTime: 0,
    // The card stays mounted while closed, so its cached figure outlives a close. Always stale,
    // so every open fetches again; with the app's 30-second default a reopen fetched nothing and
    // the card waited for data newer than the open forever.
    staleTime: 0,
    retry: false,
  };
}

/**
 * Cancel a live event with an optional note for the people going. `shown` is the money impact
 * the sheet showed (paid events, the event's own host): the API refuses the cancel (409
 * `cancel_changed`, nothing changed) when it would now refund others or another amount. The new
 * impact replaces the sheet's and comes back as `impactChanged`, not as an error.
 */
export function useCancelEvent(eventId: string, slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      reason: string;
      shown?: { refunded: number; refundCents: number };
    }) => {
      const reason = v.reason.trim();
      const res = await api.POST('/v1/events/{id}/cancel', {
        params: { path: { id: eventId } },
        body: {
          ...(reason ? { reason: reason.slice(0, 500) } : {}),
          ...(v.shown && {
            expectedRefunded: v.shown.refunded,
            expectedRefundCents: v.shown.refundCents,
          }),
        },
      });
      const changed = cancelChanged(res.error);
      if (changed) {
        qc.setQueryData(manageKeys.impact(eventId), changed);
        return { impactChanged: changed };
      }
      const event = await unwrap(Promise.resolve(res));
      await refreshManaged(qc, eventId, slug);
      return { event };
    },
  });
}

/**
 * Everything the manage screen shows, and the lists the event appears in. After a
 * cancel, a pull to refresh, and coming back from the website (publish, edit, approve).
 */
export function refreshManaged(
  qc: ReturnType<typeof useQueryClient>,
  eventId: string,
  slug: string,
) {
  return Promise.all([
    refreshEventChanged(qc, slug),
    qc.invalidateQueries({ queryKey: manageKeys.manage(eventId) }),
    qc.invalidateQueries({ queryKey: payKeys.payouts }),
  ]);
}
