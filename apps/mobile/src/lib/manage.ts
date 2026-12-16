// Queries and the cancel action for the manage screen (5.8, 5.11). The rules are in manage-state.ts.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from './api';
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

/** What cancelling does to people's money (5.11). The event's own host only; others get 403. */
export function useCancelImpact(eventId: string | undefined, enabled: boolean) {
  return useQuery({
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
    retry: false,
  });
}

/** Cancel a live event with an optional note for the people going. */
export function useCancelEvent(eventId: string, slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (reason: string) =>
      unwrap(
        api.POST('/v1/events/{id}/cancel', {
          params: { path: { id: eventId } },
          body: reason.trim() ? { reason: reason.trim().slice(0, 500) } : {},
        }),
      ),
    onSuccess: () => refreshManaged(qc, eventId, slug),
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
