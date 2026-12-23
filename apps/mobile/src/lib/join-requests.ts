// What the manage screen says about requests to join (screen 5.9). Pure, so the rules are
// unit-tested. Only free events have them: the API refuses a price on an event people ask to
// join (`paid_no_approval`), and only paid events have a waitlist.
import type { Schemas } from '@outpost/api-client';
import { isLive, isLiveNow, type Line } from './manage-state';

type Manage = Schemas['ManageEventDto'];
type Event = Pick<
  Schemas['EventDetailDto'],
  'status' | 'visibility' | 'startsAt' | 'endsAt' | 'spots'
>;

export interface RequestsView {
  /** The API gives nobody a spot once the event has started or is off; declining still works. */
  canApprove: boolean;
  /** Said above the list when approving will not work, or probably won't. */
  hint: Line | null;
}

/** Null: no requests section, because nobody asks to join this event (or nobody can any more). */
export function requestsView(
  event: Event,
  requestCount: number,
  now = new Date(),
): RequestsView | null {
  if (event.visibility !== 'approval') return null;
  if (requestCount === 0) {
    return isLiveNow(event, now) ? { canApprove: true, hint: null } : null;
  }
  if (!isLive(event.status) || new Date(event.startsAt) <= now) {
    return { canApprove: false, hint: { key: 'manage.requestsClosed' } };
  }
  // The count can be old, so Approve stays on and the API decides.
  if (event.spots.open <= 0) return { canApprove: true, hint: { key: 'manage.requestsFull' } };
  return { canApprove: true, hint: null };
}

/** The request is not waiting any more: withdrawn, answered by another host, or its account closed. */
export function requestGone(code: string | undefined): boolean {
  return code === 'request_already_decided' || code === 'request_not_found';
}

/** The host's words for a refusal, or null to use the API error's own message. */
export function decisionProblem(code: string | undefined, name: string): Line | null {
  if (requestGone(code)) return { key: 'manage.requestGone', values: { name } };
  // The API's own message ("Try another date") is written for the person joining.
  if (code === 'event_full') return { key: 'manage.requestsFull' };
  return null;
}

/** The loaded manage data without a request that has just been settled. */
export function withoutRequest<T extends Pick<Manage, 'requests'>>(
  data: T,
  participationId: string,
): T {
  return { ...data, requests: data.requests.filter((r) => r.participationId !== participationId) };
}
