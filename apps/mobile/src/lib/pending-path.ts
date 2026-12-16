// Where to go after sign-in and onboarding, e.g. the event someone opened from a link.
// The link may carry an invite token, so it is dropped when a session ends: the next
// person to sign in on this phone must not land on the last person's invite-only event.
// A link saved before sign-in (no session yet) is untouched, so signing up from a shared
// link still works.
import { onSessionCleared } from './session';

let pendingPath: string | null = null;

export function setPendingPath(path: string | null) {
  pendingPath = path && path.startsWith('/') && !path.startsWith('//') ? path : null;
}

export function takePendingPath(): string | null {
  const p = pendingPath;
  pendingPath = null;
  return p;
}

onSessionCleared(() => {
  pendingPath = null;
});
