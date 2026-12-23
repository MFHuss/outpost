import { describe, expect, it } from 'vitest';
import {
  nextPageFailed,
  refused,
  resultsAnnouncement,
  resultsLine,
  showsLoadError,
  venueSearchNote,
} from './query-state';

describe('resultsAnnouncement', () => {
  const base = { loading: false, failed: false, filtered: true, results: resultsLine(7, false) };

  it('reads the count for a filter, and the error when the load failed', () => {
    expect(resultsAnnouncement(base)).toEqual({ key: 'explore.results', count: 7 });
    expect(resultsAnnouncement({ ...base, failed: true })?.key).toBe('errors.generic');
  });

  it('says nothing while loading or before any filter is chosen', () => {
    expect(resultsAnnouncement({ ...base, loading: true })).toBeNull();
    expect(resultsAnnouncement({ ...base, filtered: false })).toBeNull();
  });
});

describe('showsLoadError', () => {
  it('shows the error screen when the first load failed', () => {
    expect(showsLoadError({ isLoadingError: true, isError: true })).toBe(true);
  });

  it('keeps the loaded page when a background refetch fails', () => {
    // TanStack Query 5: a failed refetch is isError with data kept, not isLoadingError.
    expect(showsLoadError({ isLoadingError: false, isError: true })).toBe(false);
  });

  it('drops the loaded page when the refetch says it is gone', () => {
    expect(showsLoadError({ isLoadingError: false, isError: true }, true)).toBe(true);
  });
});

describe('refused', () => {
  it('drops the page when a refetch is refused, such as for a suspended account', () => {
    const suspended = Object.assign(new Error('API error 403'), {
      status: 403,
      code: 'account_suspended',
    });
    expect(refused(suspended)).toBe(true);
    expect(showsLoadError({ isLoadingError: false, isError: true }, refused(suspended))).toBe(true);
  });

  it('keeps the page for other failures', () => {
    expect(refused(Object.assign(new Error('API error 500'), { status: 500 }))).toBe(false);
    expect(refused(new TypeError('Network request failed'))).toBe(false);
    expect(refused(null)).toBe(false);
  });
});

describe('nextPageFailed', () => {
  it('offers a retry by the button after a failed Show more, and not while retrying', () => {
    expect(nextPageFailed({ isFetchNextPageError: true, isFetchingNextPage: false })).toBe(true);
    expect(nextPageFailed({ isFetchNextPageError: true, isFetchingNextPage: true })).toBe(false);
    expect(nextPageFailed({ isFetchNextPageError: false, isFetchingNextPage: false })).toBe(false);
  });
});

describe('resultsLine', () => {
  it('gives a total only when every page is loaded', () => {
    expect(resultsLine(20, true)).toEqual({ key: 'explore.resultsShowing', count: 20 });
    expect(resultsLine(7, false)).toEqual({ key: 'explore.results', count: 7 });
  });
});

describe('venueSearchNote', () => {
  const base = { searching: true, loading: false, failed: false, count: 0 };

  it('says no places match only when the search answered with none', () => {
    expect(venueSearchNote(base)).toBe('create.venueEmpty');
  });

  it('says the search failed when it did, not that nothing matches', () => {
    expect(venueSearchNote({ ...base, failed: true })).toBe('create.venueSearchFailed');
  });

  it('says nothing while searching, with results, or when not searching', () => {
    expect(venueSearchNote({ ...base, loading: true })).toBeNull();
    expect(venueSearchNote({ ...base, count: 3 })).toBeNull();
    expect(venueSearchNote({ ...base, searching: false, failed: true })).toBeNull();
  });
});
