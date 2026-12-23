// Recap photo requests (ADR 0050). Photo links in these answers are signed and
// last 15 minutes: they live only in the query cache (memory), which is emptied
// on sign-out, and are never logged.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { File } from 'expo-file-system';
import type { Schemas } from '@outpost/api-client';
import { api, ApiRequestError, unwrap } from './api';
import { CHECK_POLL_MS, checkPoll, oldestChecking } from './recap-state';
import type { Audience, UploadCalls } from './recap-upload';
import { keys } from './queries';
import { useSessionStatus } from './session';

export const recapKeys = {
  all: ['recaps'] as const,
  gallery: (eventId: string) => ['recaps', 'event', eventId] as const,
  mine: ['recaps', 'mine'] as const,
  community: (slug: string) => ['recaps', 'community', slug] as const,
};

/** Anything a photo action changes: every gallery, your photos, and the event pages. */
export function refreshRecaps(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: recapKeys.all }),
    qc.invalidateQueries({ queryKey: ['event'] }),
  ]);
}

/**
 * One event's photos. With `poll`, fetched again every 3 seconds while one of
 * your photos is being checked, for two minutes (recap-state.ts, `checkPoll`).
 */
export function useRecapGallery(eventId: string | undefined, enabled: boolean, poll = false) {
  const signedIn = useSessionStatus() === 'signedIn';
  return useInfiniteQuery({
    queryKey: recapKeys.gallery(eventId ?? ''),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/v1/events/{id}/recaps', {
          params: { path: { id: eventId! }, query: pageParam ? { cursor: pageParam } : {} },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: enabled && signedIn && !!eventId,
    refetchInterval: (query) => {
      if (!poll) return false;
      const items = query.state.data?.pages.flatMap((p) => p.items) ?? [];
      return checkPoll(items, oldestChecking(items), Date.now()).poll ? CHECK_POLL_MS : false;
    },
    retry: (count, error) => count < 2 && !(error instanceof ApiRequestError && error.status < 500),
  });
}

export function useMyRecaps() {
  const signedIn = useSessionStatus() === 'signedIn';
  return useInfiniteQuery({
    queryKey: recapKeys.mine,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      unwrap(
        api.GET('/v1/me/recaps', { params: { query: pageParam ? { cursor: pageParam } : {} } }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: signedIn,
  });
}

export function useCommunityRecaps(slug: string, enabled: boolean) {
  const signedIn = useSessionStatus() === 'signedIn';
  return useQuery({
    queryKey: recapKeys.community(slug),
    queryFn: () => unwrap(api.GET('/v1/communities/{slug}/recaps', { params: { path: { slug } } })),
    enabled: enabled && signedIn,
    retry: false,
  });
}

/** A photo action, then everything it touches is fetched again. */
export function useRecapAction<V, R = unknown>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: run, onSuccess: () => void refreshRecaps(qc) });
}

export function deleteRecap(id: string) {
  return unwrap(api.DELETE('/v1/recaps/{id}', { params: { path: { id } } }));
}

export function takeMeOut(id: string) {
  return unwrap(api.POST('/v1/recaps/{id}/take-me-out', { params: { path: { id } } }));
}

export function setPhotosAllowed({ eventId, allowed }: { eventId: string; allowed: boolean }) {
  return unwrap(
    api.PUT('/v1/events/{id}/photos', { params: { path: { id: eventId } }, body: { allowed } }),
  );
}

export function fileReport(body: Schemas['ReportBody']) {
  return unwrap(api.POST('/v1/reports', { body }));
}

/** Once the host switch changes, the event page and its galleries are out of date. */
export function useSetPhotosAllowed(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: setPhotosAllowed,
    onSuccess: (event) => {
      qc.setQueriesData({ queryKey: keys.event(slug) }, (old: unknown) => (old ? event : old));
      void refreshRecaps(qc);
    },
  });
}

/** The four upload steps against the real API and storage. */
export function uploadCalls(eventId: string): UploadCalls {
  return {
    ticket: (byteSize) =>
      unwrap(
        api.POST('/v1/media', {
          body: { purpose: 'recap', contentType: 'image/jpeg', byteSize },
        }),
      ),
    async put(uploadUrl, uri) {
      let response: Response;
      try {
        response = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'image/jpeg' },
          body: new File(uri),
        });
      } catch {
        throw new ApiRequestError(0);
      }
      // Storage's own error text is not shown or logged: it can echo the signed link.
      if (!response.ok) throw new ApiRequestError(response.status);
    },
    complete: (mediaId) =>
      unwrap(api.POST('/v1/media/{id}/complete', { params: { path: { id: mediaId } } })),
    async attach(mediaId, audience: Audience) {
      await unwrap(
        api.POST('/v1/events/{id}/recaps', {
          params: { path: { id: eventId } },
          body: { mediaId, audience },
        }),
      );
    },
  };
}
