import { isOverStatus } from '@outpost/validation';

export { isCalledOff, isJoinableNow, isOverStatus, showsNoChargeNotice } from '@outpost/validation';

/**
 * Still on for the host: open or confirmed and not yet over. An event keeps its status for a
 * while after it ends (until the job that completes it runs), so the status alone would still
 * offer edit, share and cancel on an event that has already happened.
 */
export function isLiveNow(
  event: { status: string; endsAt: string | Date },
  now = new Date(),
): boolean {
  return (event.status === 'open' || event.status === 'confirmed') && new Date(event.endsAt) > now;
}

/** Which banner key the event page shows at the top, or null when there is nothing to say. */
export function eventBannerKey(
  status: string,
  started: boolean,
):
  | 'event.cancelled'
  | 'event.completed'
  | 'event.notHappening'
  | 'event.draft'
  | 'event.started'
  | null {
  if (status === 'cancelled_by_host') return 'event.cancelled';
  if (isOverStatus(status)) return 'event.completed';
  if (status === 'not_happening') return 'event.notHappening';
  if (status === 'draft') return 'event.draft';
  return (status === 'open' || status === 'confirmed') && started ? 'event.started' : null;
}
