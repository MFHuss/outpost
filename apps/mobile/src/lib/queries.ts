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
  // Under 'explore', so whatever refreshes the list refreshes these.
  popular: ['explore', 'popular'] as const,
  forYou: ['explore', 'for-you'] as const,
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
export function useExplore(filters: ExploreFilters, now: Date) {
  const query = exploreQuery(filters, now);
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

/** Screen 3.1's shelves. Only wanted on the plain, unfiltered page. */
export function usePopular(enabled: boolean) {
  return useQuery({
    queryKey: keys.popular,
    queryFn: () => unwrap(api.GET('/v1/explore/popular')),
    enabled,
  });
}

export function useForYou(enabled: boolean) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: keys.forYou,
    queryFn: () => unwrap(api.GET('/v1/explore/for-you')),
    enabled: enabled && signedIn,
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

/**
 * After anything that changes an event or someone's place at it (join, leave, a paid
 * commit, a cancel, a publish): every list that shows events. Home and Plans are tabs
 * that stay mounted, so they only change if invalidated here.
 */
export function refreshEventChanged(qc: ReturnType<typeof useQueryClient>, slug?: string) {
  return Promise.all(
    [
      slug ? keys.event(slug) : ['event'],
      keys.plans,
      ['explore'],
      socialKeys.home,
      keys.unread,
    ].map((queryKey) => qc.invalidateQueries({ queryKey })),
  );
}

/** After joining or leaving: the event, plans and home all change. */
export function useParticipation(eventId: string, slug: string) {
  const qc = useQueryClient();
  const refresh = () => refreshEventChanged(qc, slug);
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

// M4: people, saves, crews, communities, Home, invites, privacy ---------------

type Privacy = Schemas['PrivacyDto'];

export const socialKeys = {
  home: ['home'] as const,
  person: (username: string) => ['person', username] as const,
  people: ['people'] as const,
  crews: ['crews'] as const,
  privacy: ['privacy'] as const,
  communities: (q: string, tag: string) => ['communities', 'list', q, tag] as const,
  myCommunities: ['communities', 'mine'] as const,
  hostedCommunities: ['communities', 'hosting'] as const,
  community: (slug: string) => ['communities', 'one', slug] as const,
  related: (slug: string) => ['communities', 'related', slug] as const,
  members: (slug: string) => ['communities', 'members', slug] as const,
  invitable: (eventId: string) => ['invitable', eventId] as const,
  atEvent: (eventId: string) => ['at-event', eventId] as const,
};

/**
 * After saving, blocking, following and the like: whatever shows people or
 * communities may now be different (the web's `refreshAll`, for the same reason).
 */
export function refreshSocial(qc: ReturnType<typeof useQueryClient>) {
  return Promise.all(
    [
      socialKeys.home,
      ['person'],
      socialKeys.people,
      socialKeys.crews,
      ['communities'],
      ['invitable'],
      ['at-event'],
      keys.plans,
      keys.me,
      // A block hides that person's events and their place in who's going.
      ['explore'],
      ['event'],
    ].map((queryKey) => qc.invalidateQueries({ queryKey })),
  );
}

/** Screen 2.1. */
export function useHome() {
  return useQuery({
    queryKey: socialKeys.home,
    queryFn: () => unwrap(api.GET('/v1/home')),
    enabled: useSignedIn(),
  });
}

/** Screen 7.1. A 404 is "not found" (also what someone who blocked you gets). */
export function usePerson(username: string) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: socialKeys.person(username),
    queryFn: () => unwrap(api.GET('/v1/people/{username}', { params: { path: { username } } })),
    enabled: signedIn && !!username,
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiRequestError && error.status === 404),
  });
}

/** Friends, people you met, who saved you, blocked and muted (7.3, 9.7). */
export function usePeople() {
  return useQuery({
    queryKey: socialKeys.people,
    queryFn: () => unwrap(api.GET('/v1/me/people')),
    enabled: useSignedIn(),
  });
}

export function useCrews() {
  return useQuery({
    queryKey: socialKeys.crews,
    queryFn: () => unwrap(api.GET('/v1/me/crews')),
    enabled: useSignedIn(),
  });
}

export function usePrivacy() {
  return useQuery({
    queryKey: socialKeys.privacy,
    queryFn: () => unwrap(api.GET('/v1/me/privacy')),
    enabled: useSignedIn(),
  });
}

/** Browse and search communities (Explore's "Communities"). */
export function useCommunities(q: string, tag: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: socialKeys.communities(q, tag),
    queryFn: () =>
      unwrap(
        api.GET('/v1/communities', {
          params: { query: { ...(q && { q }), ...(tag && { tag }) } },
        }),
      ),
  });
}

export function useMyCommunities() {
  return useQuery({
    queryKey: socialKeys.myCommunities,
    queryFn: () => unwrap(api.GET('/v1/communities/mine')),
    enabled: useSignedIn(),
  });
}

/** Communities the person can post an event in. */
export function useHostedCommunities() {
  return useQuery({
    queryKey: socialKeys.hostedCommunities,
    queryFn: () => unwrap(api.GET('/v1/communities/hosting')),
    enabled: useSignedIn(),
  });
}

export function useCommunity(slug: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: socialKeys.community(slug),
    queryFn: () => unwrap(api.GET('/v1/communities/{slug}', { params: { path: { slug } } })),
    retry: (count, error) =>
      count < 2 && !(error instanceof ApiRequestError && error.status === 404),
  });
}

export function useRelatedCommunities(slug: string) {
  return useQuery({
    queryKey: socialKeys.related(slug),
    queryFn: () =>
      unwrap(api.GET('/v1/communities/{slug}/related', { params: { path: { slug } } })),
  });
}

export function useCommunityMembers(slug: string) {
  return useQuery({
    queryKey: socialKeys.members(slug),
    queryFn: () =>
      unwrap(api.GET('/v1/communities/{slug}/members', { params: { path: { slug } } })),
    enabled: useSignedIn(),
  });
}

/**
 * Friends who can be invited to an event (4.10). The API answers 403 when the
 * person isn't going or the host turned guest invites off, which means "nothing
 * to offer", so it isn't retried.
 */
export function useInvitable(eventId: string, enabled: boolean) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: socialKeys.invitable(eventId),
    queryFn: () =>
      unwrap(api.GET('/v1/events/{id}/invitable', { params: { path: { id: eventId } } })),
    enabled: enabled && signedIn,
    retry: false,
  });
}

/** Who else was at an event, for feedback and saving people (4.13, 7.2). */
export function usePeopleAtEvent(eventId: string, enabled: boolean) {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: socialKeys.atEvent(eventId),
    queryFn: () => unwrap(api.GET('/v1/events/{id}/people', { params: { path: { id: eventId } } })),
    enabled: enabled && signedIn,
    retry: false,
  });
}

/**
 * One action that changes the social graph, then refreshes everything it touches.
 * The action throws ApiRequestError on failure, so screens show `errorKey(error)`.
 */
export function useSocialAction<V = void, R = unknown>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => refreshSocial(qc),
  });
}

/** Default attendance visibility and "go quietly" categories, shown at once and rolled back on failure. */
export function useSetPrivacy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas['PrivacyBody']) => unwrap(api.PATCH('/v1/me/privacy', { body })),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: socialKeys.privacy });
      const before = qc.getQueryData<Privacy>(socialKeys.privacy);
      if (before) {
        qc.setQueryData<Privacy>(socialKeys.privacy, {
          defaultAttendanceVisibility:
            body.defaultAttendanceVisibility ?? before.defaultAttendanceVisibility,
          quietByTagCategory: { ...before.quietByTagCategory, ...body.quietByTagCategory },
        });
      }
      return { before };
    },
    onError: (_e, _v, ctx) => ctx?.before && qc.setQueryData(socialKeys.privacy, ctx.before),
    onSettled: () => qc.invalidateQueries({ queryKey: socialKeys.privacy }),
  });
}

/** Private identity interests (9.2): view and delete only in the app. Errors (e.g. switched off) hide the card. */
export function usePrivateInterests() {
  return useQuery({
    queryKey: ['private-interests'] as const,
    queryFn: () => unwrap(api.GET('/v1/me/private-interests')),
    enabled: useSignedIn(),
    retry: false,
  });
}

export function useDeletePrivateInterests() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(api.DELETE('/v1/me/private-interests')),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['private-interests'] }),
        qc.invalidateQueries({ queryKey: ['explore'] }),
      ]),
  });
}
