import { redirect } from 'next/navigation';
import { sessionRefused } from './session-refused';

type Answer<T> = { data?: T; error?: unknown; response: Response };

/**
 * The answer to a "show me this one thing" call, or null when the page should
 * say it isn't there. Any 4xx keeps answering null, as it always has: the API
 * answers a blocked, suspended or signed-out viewer with a 4xx, and those must
 * stay indistinguishable from "not found". A 5xx or a rate limit is a failure
 * on our side, so it throws and the route's error.tsx offers "Try again"
 * (and the HTTP status is a 500, never a 404 a search engine would act on).
 */
export function foundOrThrow<T>(answer: Answer<T>, what: string): T | null {
  if (answer.data !== undefined) return answer.data;
  const { status } = answer.response;
  const missing =
    status >= 400 && status < 500 && (status !== 429 || sessionRefused(status, answer.error));
  if (missing) return null;
  throw new Error(`Could not load ${what} (HTTP ${status})`);
}

/**
 * For a signed-in page's own list: the list, or the person is sent where they
 * belong (sign in again and come back to `back`, finish setting up, or the
 * suspended page). Only a failure on our side throws, so error.tsx and its
 * "Try again" never show to someone Try again can't help. Never "you have none".
 */
export function listOrLeave<T>(answer: Answer<T>, what: string, back: string): T {
  if (answer.data !== undefined) return answer.data;
  const { status } = answer.response;
  if (sessionRefused(status, answer.error)) {
    redirect(`/auth/sign-in?next=${encodeURIComponent(back)}`);
  }
  const code = (answer.error as { code?: unknown } | undefined)?.code;
  if (code === 'onboarding_required') redirect('/onboarding');
  if (code === 'account_suspended') redirect('/suspended');
  throw new Error(`Could not load ${what} (HTTP ${status})`);
}
