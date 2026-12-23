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

/**
 * Why "I'm in too" on Home ended on the event page (`join=no`), only while it is still true: the
 * free plan filled up, or joining is still offered here (`bar`). Otherwise the page itself says
 * why (cancelled, over, for people who were invited). The same rule as the web's page.
 */
export function refusedJoinKey(
  event: {
    price: unknown;
    spots: { open: number };
    viewer: { participationStatus?: string | null };
  },
  { joinable, bar }: { joinable: boolean; bar: boolean },
): 'errors.api.event_full' | 'joined.notYet' | null {
  const { price, spots, viewer } = event;
  if (!price && joinable && spots.open <= 0 && !viewer.participationStatus) {
    return 'errors.api.event_full';
  }
  return bar ? 'joined.notYet' : null;
}

/**
 * Whether the page still has a refused join from Home to answer. `join` is only in the address on
 * arrival (the page clears it), so this remembers it, until they do have a spot or a request.
 */
export const stillRefused = (
  before: boolean,
  join: string | undefined,
  status: string | null | undefined,
): boolean =>
  !['going', 'waitlisted', 'requested'].includes(status ?? '') && (before || join === 'no');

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

/**
 * How the screen after joining sends someone who isn't going to the event page. Null while another
 * screen covers it: back and replace act on the screen on top. It is asked again on return.
 */
export function wayToEventPage(
  { elsewhere, focused }: { elsewhere: boolean; focused: boolean },
  stack: Stack | undefined,
  slug: string,
): 'back' | 'replace' | null {
  if (!elsewhere || !focused) return null;
  return isOverEventPage(stack, slug) ? 'back' : 'replace';
}
