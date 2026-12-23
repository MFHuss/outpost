// "Not now" to a policy (ADR 0052). Kept in memory only, so the question comes back the next
// time the app starts, and for a newer version. It ends with the session: the next person to
// sign in on this phone is asked for themselves.
import { hasSession, onSessionCleared } from './session';

let later: string | null = null;

/** `key` is policiesKey() of what was asked; '' (nothing left to answer) is ignored. */
export function putOffPolicies(key: string) {
  // The question also closes when someone signs out from it, which is not an answer.
  if (key && hasSession()) later = key;
}

export const arePutOff = (key: string) => later === key;

onSessionCleared(() => {
  later = null;
});
