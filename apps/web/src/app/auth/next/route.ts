import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { env } from '@/lib/env';
import { cookieNames, expiredCookie, safeNextPath } from '@/lib/session';

/**
 * The last step for someone already set up: go where sign-in started (a shared
 * event link, usually) and forget it, so later visits to / land on Home.
 * Server components can't clear a cookie, so onboarding sends people here.
 */
export async function GET() {
  const { APP_URL } = env();
  const name = cookieNames(APP_URL).nextPath;
  const path = safeNextPath((await cookies()).get(name)?.value) ?? '/home';
  const response = NextResponse.redirect(new URL(path, APP_URL), 303);
  response.cookies.set(expiredCookie(name, APP_URL));
  return response;
}
