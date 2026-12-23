import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';
import { singleLine } from '@outpost/validation';

// The venue's answer page (ADR 0049). Pure, so each state and every query
// value it accepts are tested on their own.

export type VenueLinkView = Schemas['VenueLinkViewDto'];

/**
 * Text from others (a host's or venue's name) put inside one of our sentences, in
 * a first-strong isolate, so direction marks in it can't reorder the rest of the
 * line. The string form of `<bdi>`, for values that go through `t()`.
 */
export const isolate = (s: string) => `⁨${s}⁩`;

/** Error codes the page may show from `?e=`. Anything else shows the generic line. */
const ERRORS = [
  'request_changed',
  'already_answered',
  'answer_too_late',
  'request_closed',
  'event_started',
  'note_has_link',
  'note_too_long',
  'slow_down',
  'generic',
] as const;
export type VenueLinkError = (typeof ERRORS)[number];

const DONE = ['answered', 'withdrawn', 'not_us', 'bad_request', 'stop_emails'] as const;
export type VenueLinkDone = (typeof DONE)[number];

export function pickError(value: string | string[] | undefined): VenueLinkError | null {
  return typeof value === 'string' && (ERRORS as readonly string[]).includes(value)
    ? (value as VenueLinkError)
    : null;
}

export function pickDone(value: string | string[] | undefined): VenueLinkDone | null {
  return typeof value === 'string' && (DONE as readonly string[]).includes(value)
    ? (value as VenueLinkDone)
    : null;
}

export function errorMessageKey(code: VenueLinkError): MessageKey {
  switch (code) {
    case 'note_too_long':
      return 'errors.join.noteLong';
    case 'slow_down':
      return 'venueAnswer.slowDown';
    case 'generic':
      return 'errors.generic';
    default:
      return `errors.api.${code}`;
  }
}

/**
 * Whether a `?done=` outcome fits what the API now says. A flag leaves no mark on
 * the view (it has no flagged kinds), so a flag's banner is a neutral thanks that
 * claims nothing happened: anyone can type `?done=stop_emails` into the address.
 */
export function doneMatches(done: VenueLinkDone, state: VenueLinkView['state']): boolean {
  if (done === 'answered') return state === 'accepted' || state === 'declined';
  if (done === 'withdrawn') return state === 'withdrawn';
  return true;
}

export function doneMessageKey(done: VenueLinkDone): MessageKey {
  switch (done) {
    case 'answered':
      return 'venueAnswer.answered';
    case 'withdrawn':
      return 'venueAnswer.withdrawn';
    default:
      return 'venueAnswer.flagThanks';
  }
}

/**
 * Whether a `?e=` error can still apply to the link as the API now reports it, so
 * an old or hand-made URL doesn't show a refusal that no longer fits.
 */
export function errorMatches(error: VenueLinkError, state: VenueLinkView['state']): boolean {
  switch (error) {
    case 'request_changed':
      return state === 'changed';
    case 'already_answered':
      return state === 'accepted' || state === 'declined';
    case 'answer_too_late':
      return state === 'expired';
    case 'request_closed':
    case 'event_started':
      return state === 'closed' || state === 'withdrawn';
    case 'note_has_link':
    case 'note_too_long':
      // Only next to a note field that is still there.
      return state === 'open' || state === 'withdrawable';
    case 'slow_down':
    case 'generic':
      // The "Something wrong?" form is on every valid page.
      return true;
  }
}

/** The status line for each state. `open` and `withdrawable` also show the details and a form. */
export function stateLine(
  view: Pick<VenueLinkView, 'state' | 'answeredAt'> & { ended?: VenueLinkView['ended'] },
  when: (iso: string) => string,
): { key: MessageKey; vars?: Record<string, string> } {
  const at = view.answeredAt ? when(view.answeredAt) : '';
  // A flag that closed the request has its own line: the venue never pressed no.
  if ((view.state === 'declined' || view.state === 'closed') && view.ended === 'flagged') {
    return { key: 'venueAnswer.flagged' };
  }
  // "Stop emails" also closes requests at this address that nobody opened: it
  // says why, without claiming anyone looked at this one.
  if (view.state === 'declined' && view.ended === 'emails_stopped') {
    return { key: 'venueAnswer.emailsStopped' };
  }
  switch (view.state) {
    case 'open':
      return { key: 'venueAnswer.openTitle' };
    case 'accepted':
      return { key: 'venueAnswer.accepted', vars: { when: at } };
    case 'declined':
      return view.ended === 'said_no' && at
        ? { key: 'venueAnswer.saidNo', vars: { when: at } }
        : { key: 'venueAnswer.declined', vars: { when: at } };
    case 'withdrawable':
      return { key: 'venueAnswer.withdrawable' };
    case 'withdrawn':
      return { key: 'venueAnswer.withdrawn' };
    case 'changed':
      return { key: 'venueAnswer.changed' };
    case 'expired':
      return { key: 'venueAnswer.expired' };
    case 'moved':
      return { key: 'venueAnswer.moved' };
    case 'closed':
      // Never says who ended it or why: the host's account and staff are not the venue's business.
      return view.ended === 'called_off'
        ? { key: 'venueAnswer.calledOff' }
        : { key: 'venueAnswer.closed' };
  }
}

/** What the submit route sends to the API, read from a plain form post. */
export type VenueSubmit =
  | {
      op: 'answer';
      answer: 'yes' | 'no';
      reason?: 'fully_booked' | 'too_big' | 'closed' | 'other';
      note?: string;
    }
  | { op: 'withdraw'; note?: string }
  | { op: 'flag'; kind: 'not_us' | 'bad_request' | 'stop_emails' };

const REASONS = ['fully_booked', 'too_big', 'closed', 'other'] as const;
const KINDS = ['not_us', 'bad_request', 'stop_emails'] as const;

export function readSubmit(form: FormData): VenueSubmit | null {
  const op = form.get('op');
  // Folded to one line first, as the API does, so a line break doesn't count twice
  // (a textarea posts it as \r\n) and push a 280-character note over the limit.
  const note = singleLine(String(form.get('note') ?? '')).trim() || undefined;
  if (op === 'answer') {
    const answer = form.get('answer');
    if (answer !== 'yes' && answer !== 'no') return null;
    const reason = String(form.get('reason') ?? '');
    return {
      op,
      answer,
      // A reason only goes with a no.
      reason:
        answer === 'no' && (REASONS as readonly string[]).includes(reason)
          ? (reason as (typeof REASONS)[number])
          : undefined,
      note,
    };
  }
  if (op === 'withdraw') return { op, note };
  if (op === 'flag') {
    const kind = String(form.get('kind') ?? '');
    return (KINDS as readonly string[]).includes(kind)
      ? { op, kind: kind as (typeof KINDS)[number] }
      : null;
  }
  return null;
}
