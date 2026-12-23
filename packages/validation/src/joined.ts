// The moment after joining, and who may join in one tap (docs/design/your-week-build-plan.md,
// W6). Pure functions shared by the web and the Expo app, like week.ts: the clock is passed in.
import { weekDays, type WeekEvent } from './week.js';

/** The few fields "I'm in too" reads. The API's EventSummaryDto and EventDetailDto fit. */
export interface OneStepEvent {
  startsAt: string;
  status: string;
  visibility: string;
  price: unknown;
  spots: { open: number };
  viewer: { role: string; participationStatus?: string | null };
}

/**
 * Whether one tap can join this plan: free, open to anyone, with room, not started, and the
 * person has no place in it. Everything else needs the plan's own page (a card, a note to the
 * host, an invite, a waitlist).
 */
export function joinsInOneStep(event: OneStepEvent, now: Date): boolean {
  const { role, participationStatus: mine } = event.viewer;
  return (
    (event.status === 'open' || event.status === 'confirmed') &&
    Date.parse(event.startsAt) > now.getTime() &&
    event.price === null &&
    event.visibility === 'open' &&
    event.spots.open > 0 &&
    role !== 'host' &&
    (!mine || mine === 'cancelled')
  );
}

export interface JoinedMoment {
  /**
   * short: a paid plan that still needs people, so the page leads with the count and the link
   * to share. in: every other case.
   */
  form: 'short' | 'in';
  /** The plan is inside the seven days Home shows (or already running). */
  inWeek: boolean;
  /** A paid plan's go/no-go still ahead, or null. `needed` is 0 when enough are in so far. */
  decision: { at: string; needed: number } | null;
}

/**
 * What the page says to someone who is going. `spots.taken` has to be read after they joined:
 * it counts them. A free plan happens whatever the count, so it never says how many it needs.
 */
export function joinedMoment(event: WeekEvent, now: Date): JoinedMoment {
  const at = event.price?.goNoGoAt;
  const undecided = event.status === 'open' && !!at && Date.parse(at) > now.getTime();
  const decision = undecided
    ? { at, needed: Math.max(event.spots.min - event.spots.taken, 0) }
    : null;
  const date = event.startsAtLocal.slice(0, 10);
  const days = weekDays(now);
  return {
    form: decision?.needed ? 'short' : 'in',
    inWeek: date <= days[days.length - 1]!,
    decision,
  };
}
