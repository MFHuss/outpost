// TanStack Query hooks over the typed client. Plain TanStack Query rather than
// openapi-react-query: see docs/architecture/mobile.md ("Data fetching").
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Schemas } from '@outpost/api-client';
import { api, ApiRequestError, unwrap } from './api';
import { exploreQuery, type ExploreFilters } from './explore-query';
import { useSessionStatus } from './session';

export type PlansTab = 'going' | 'hosting' | 'past';

export const keys = {
  me: ['me'] as const,
  tags: ['tags'] as const,
  explore: (q: ReturnType<typeof exploreQuery>) => ['explore', q] as const,
  event: (slug: string) => ['event', slug] as const,
  plans: ['plans'] as const,
  plansTab: (tab: PlansTab) => ['plans', tab] as const,
  notifications: ['notifications'] as const,
  unread: ['notifications', 'unread'] as const,
  settings: ['settings'] as const,
};

function useSignedIn() {
  return useSessionStatus() === 'signedIn';
}

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: () => unwrap(api.GET('/v1/me')),
    enabled: useSignedIn(),
  });
}

/** Tags change rarely; keep them for the session. */
export function useTags() {
  return useQuery({
    queryKey: keys.tags,
    queryFn: () => unwrap(api.GET('/v1/tags')),
    staleTime: 60 * 60_000,
  });
}

/** Explore is a page at a time with "Show more", never an endless scroll (vision.md). */
export function useExplore(filters: ExploreFilters) {
  const query = exploreQuery(filters);
  return useInfiniteQuery({
    queryKey: keys.explore(query),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/v1/explore', {
          params: { query: { ...query, ...(pageParam && { cursor: pageParam }) } },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useEvent(slug: string, invite?: string) {
  const signedIn = useSignedIn();
  return useQuery({
    // Signed-in viewers see their own state, so the key includes it.
    queryKey: [...keys.event(slug), invite ?? null, signedIn],
    queryFn: () =>
      unwrap(
        api.GET('/v1/events/by-slug/{slug}', {
          params: { path: { slug }, query: invite ? { invite } : {} },
        }),
      ),
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiRequestError && error.status === 404),
  });
}

export function usePlans(tab: PlansTab) {
  return useQuery({
    queryKey: keys.plansTab(tab),
    queryFn: () => unwrap(api.GET('/v1/me/plans', { params: { query: { tab } } })),
    enabled: useSignedIn(),
  });
}

export function useNotifications() {
  return useInfiniteQuery({
    queryKey: keys.notifications,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/v1/notifications', {
          params: { query: pageParam ? { before: pageParam } : {} },
        }),
      ),
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: useSignedIn(),
  });
}

export function useUnreadCount() {
  return useQuery({
    queryKey: keys.unread,
    queryFn: () => unwrap(api.GET('/v1/notifications/unread-count')),
    enabled: useSignedIn(),
    refetchInterval: 60_000,
  });
}

export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.POST('/v1/notifications/read', { body: {} })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.notifications }),
  });
}

export function useSettings() {
  return useQuery({
    queryKey: keys.settings,
    queryFn: () => unwrap(api.GET('/v1/me/settings')),
    enabled: useSignedIn(),
  });
}

type Settings = Schemas['NotificationSettingsDto'];

/** One email toggle at a time, shown at once and rolled back if the save fails. */
export function useSetEmailPref() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) =>
      unwrap(api.PATCH('/v1/me/settings', { body: { notificationPrefs: { [key]: on } } })),
    onMutate: async ({ key, on }) => {
      await qc.cancelQueries({ queryKey: keys.settings });
      const before = qc.getQueryData<Settings>(keys.settings);
      if (before) {
        qc.setQueryData<Settings>(keys.settings, {
          ...before,
          notificationPrefs: { ...before.notificationPrefs, [key]: on },
        });
      }
      return { before };
    },
    onError: (_e, _v, ctx) => ctx?.before && qc.setQueryData(keys.settings, ctx.before),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.settings }),
  });
}

/** After joining or leaving: the event, plans and home all change. */
export function useParticipation(eventId: string, slug: string) {
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.event(slug) }),
      qc.invalidateQueries({ queryKey: keys.plans }),
      qc.invalidateQueries({ queryKey: ['explore'] }),
    ]);
  const join = useMutation({
    mutationFn: (body: { note?: string; invite?: string }) =>
      unwrap(
        api.POST('/v1/events/{id}/participation', { params: { path: { id: eventId } }, body }),
      ),
    onSuccess: refresh,
  });
  const leave = useMutation({
    mutationFn: () =>
      unwrap(api.DELETE('/v1/events/{id}/participation', { params: { path: { id: eventId } } })),
    onSuccess: refresh,
  });
  return { join, leave };
}
