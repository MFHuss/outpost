/**
 * How many people the going list counts but doesn't name. They are only ever "N more going":
 * some go quietly, some show their plans to friends only, some are in a block with the viewer
 * and some are past the end of a long list (G019), and the page never says which.
 */
export function goingRest(going: { count: number; named: unknown[] }): number {
  return Math.max(going.count - going.named.length, 0);
}
