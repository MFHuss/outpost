import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { env } from './env';
import { sessionRefused } from './session-refused';
import { cookieNames, expiredCookie, nextPathCookie, safeNextPath } from './session';

/**
 * Where to land once sign-up is finished: the page the person started from
 * (a shared event link, usually), or Home.
 */
export async function peekNextPath(): Promise<string> {
  const name = cookieNames(env().APP_URL).nextPath;
  return safeNextPath((await cookies()).get(name)?.value) ?? '/home';
}

/** Server actions only: reads the destination and forgets it. */
export async function takeNextPath(): Promise<string> {
  const path = await peekNextPath();
  const { APP_URL } = env();
  (await cookies()).set(expiredCookie(cookieNames(APP_URL).nextPath, APP_URL));
  return path;
}

/**
 * Server actions only: send the person to sign in again, or to finish onboarding, and bring
 * them back to `path` afterwards. The path goes in the httpOnly op_next cookie, never the URL,
 * so an invite token in it stays out of request logs.
 */
export async function goAndComeBack(to: '/auth/sign-in' | '/onboarding', path: string) {
  const back = safeNextPath(path);
  // Onboarding means signed in already, so it gets the longer window (nextPathCookie).
  const phase = to === '/onboarding' ? 'signed-in' : 'signing-in';
  if (back) (await cookies()).set(nextPathCookie(back, env().APP_URL, phase));
  redirect(to);
}

/**
 * Server actions only: when the API refused the session (sign in again) or the person has not
 * finished onboarding (the API's 403 `onboarding_required`), sends them there and back to
 * `path`. Otherwise returns, for the action to handle the answer itself.
 */
export async function leaveIfSignedOut(status: number, error: unknown, path: string) {
  if (sessionRefused(status, error)) await goAndComeBack('/auth/sign-in', path);
  if ((error as { code?: unknown } | undefined)?.code === 'onboarding_required') {
    await goAndComeBack('/onboarding', path);
  }
}
