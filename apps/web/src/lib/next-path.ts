import 'server-only';
import { cookies } from 'next/headers';
import { env } from './env';
import { cookieNames, expiredCookie, safeNextPath } from './session';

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
