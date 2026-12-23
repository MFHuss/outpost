// The event page's bar and the way back from the screen after joining: pure, so the rules are
// unit-tested. What the pages say is in @outpost/validation (event-page.ts), shared with the web.

/** As much of the join section as has to be on screen before the bar steps aside. */
const ENOUGH = 48;

/** Whether the join section is on screen, so the bar at the foot of it has nothing to add. */
export function joinOnScreen(
  window: { top: number; bottom: number },
  join: { y: number; height: number } | null,
): boolean {
  if (!join || join.height <= 0) return false;
  const enough = Math.min(ENOUGH, join.height / 2);
  return join.y + enough <= window.bottom && join.y + join.height - enough >= window.top;
}

/**
 * Whether the bar stays at the foot of the screen. On a phone on its side, or at twice the text
 * size, it would take too much of it and is the last thing on the page instead (as on the web).
 */
export const barSticks = (window: { height: number; fontScale: number }): boolean =>
  window.height >= 480 && window.fontScale < 1.9;

/** The part of a navigation state this file reads. */
interface Stack {
  index?: number;
  routes: readonly { name: string; params?: object }[];
}

/**
 * Whether the screen under this one is this plan's own page, so leaving goes back to it (it may
 * hold the invite the person came with) instead of opening a second one.
 */
export function isOverEventPage(stack: Stack | undefined, slug: string): boolean {
  if (!stack) return false;
  const under = stack.routes[(stack.index ?? stack.routes.length - 1) - 1];
  return (
    under?.name === 'e/[slug]/index' &&
    (under.params as { slug?: string } | undefined)?.slug === slug
  );
}
