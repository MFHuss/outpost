import 'server-only';
import { cookies } from 'next/headers';
import { NEXT_PATH_COOKIE, safeNextPath } from './session';

/**
 * Where to land once sign-up is finished: the page the person started from
 * (a shared event link, usually), or Home.
 */
export async function peekNextPath(): Promise<string> {
  return safeNextPath((await cookies()).get(NEXT_PATH_COOKIE)?.value) ?? '/home';
}

/** Server actions only: reads the destination and forgets it. */
export async function takeNextPath(): Promise<string> {
  const path = await peekNextPath();
  (await cookies()).delete(NEXT_PATH_COOKIE);
  return path;
}
