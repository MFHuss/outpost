import 'server-only';
import { cookies } from 'next/headers';
import { env } from './env';
import { cookieNames } from './session';
import { staffConsoleOpen } from './staff-session';

/** The message key a locked staff action answers with. The console shows a sign-in link under it. */
export const STAFF_LOCKED = 'admin.signInAgain.locked';

/**
 * Whether this request may use the staff console (ADR 0054). The proxy decides by
 * URL path, but a server action can be posted to any page that imports it, so
 * every staff action asks again here and refuses when anything is missing.
 */
export async function staffConsoleIsOpen(): Promise<boolean> {
  try {
    const names = cookieNames(env().APP_URL);
    const jar = await cookies();
    return staffConsoleOpen({
      idToken: jar.get(names.idToken)?.value,
      lastSeen: jar.get(names.staffSeen)?.value,
    });
  } catch {
    return false;
  }
}
