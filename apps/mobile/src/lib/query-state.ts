// Small rules for what a screen shows while its queries load, refetch or fail.

/**
 * Replace a screen with ErrorState only when nothing has loaded, or what it shows is
 * gone. In TanStack Query 5 a failed background refetch sets isError and keeps the data,
 * so checking isError alone throws away the page and anything half-typed on it.
 */
export function showsLoadError(
  q: { isLoadingError: boolean; isError: boolean },
  gone = false,
): boolean {
  return q.isLoadingError || (q.isError && gone);
}

/**
 * The API refused the request (403, such as account_suspended). A refetch that answers
 * this must not leave the old page and its forms up. Reads `status` so it needs no
 * native module.
 */
export function refused(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 403;
}

/** A failed "Show more" keeps the list; the error and "Try again" sit by the button. */
export function nextPageFailed(q: {
  isFetchNextPageError: boolean;
  isFetchingNextPage: boolean;
}): boolean {
  return q.isFetchNextPageError && !q.isFetchingNextPage;
}

/**
 * The results line under Explore's filters. A total only when every page is loaded;
 * while more remain it says how many are showing, so it never claims a false total.
 */
export function resultsLine(
  loaded: number,
  hasNextPage: boolean,
): { key: 'explore.results' | 'explore.resultsShowing'; count: number } {
  return { key: hasNextPage ? 'explore.resultsShowing' : 'explore.results', count: loaded };
}

/**
 * What Explore reads out when its results change: only the count or the error, never the cards.
 * Null while loading, so the same count after another filter is read again.
 */
export function resultsAnnouncement(s: {
  loading: boolean;
  failed: boolean;
  filtered: boolean;
  results: ReturnType<typeof resultsLine>;
}): { key: ReturnType<typeof resultsLine>['key'] | 'errors.generic'; count: number } | null {
  if (s.loading) return null;
  if (s.failed) return { key: 'errors.generic', count: 0 };
  return s.filtered ? s.results : null;
}

/** The note under the venue field: a failed search is not "no places match". */
export function venueSearchNote(s: {
  searching: boolean;
  loading: boolean;
  failed: boolean;
  count: number;
}): 'create.venueSearchFailed' | 'create.venueEmpty' | null {
  if (!s.searching || s.loading) return null;
  if (s.failed) return 'create.venueSearchFailed';
  return s.count === 0 ? 'create.venueEmpty' : null;
}
