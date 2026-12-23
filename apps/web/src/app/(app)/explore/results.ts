/**
 * The results line under Explore's filters. A total only when the one page holds
 * everything: the API gives a page and whether more follow, never a full count.
 * A later page ("Show more" is a link here) says how many it adds.
 */
export function resultsLine(
  shown: number,
  { more, later }: { more: boolean; later: boolean },
): {
  key: 'explore.results' | 'explore.resultsShowing' | 'explore.resultsMore';
  count: number;
} {
  if (later) return { key: 'explore.resultsMore', count: shown };
  return { key: more ? 'explore.resultsShowing' : 'explore.results', count: shown };
}
