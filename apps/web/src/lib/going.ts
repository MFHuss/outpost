/**
 * What to say under the going list about the people it doesn't name (G019). When the API cut
 * the list short (`more`), they are just "N more": some may be quiet, some not, and the API
 * never says which. Only a list that is not cut short leaves out exactly the quiet ones.
 * An API from before `more` existed sends nothing, which reads as 0.
 */
export function goingRest(going: { count: number; named: unknown[]; more?: number }) {
  const more = going.more ?? 0;
  if (more > 0) return { kind: 'more' as const, count: more };
  return { kind: 'quiet' as const, count: Math.max(going.count - going.named.length, 0) };
}
