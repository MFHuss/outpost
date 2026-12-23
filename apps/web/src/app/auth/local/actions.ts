'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { visitorHeaders } from '@/lib/api';
import { env } from '@/lib/env';
import {
  cookieNames,
  expiredCookie,
  idTokenCookie,
  nextPathCookie,
  safeNextPath,
} from '@/lib/session';

export interface LocalSignInState {
  error?: string;
}

/** Development stand-in for Cognito managed login (AUTH_MODE=local only). */
export async function localSignIn(
  _prev: LocalSignInState,
  formData: FormData,
): Promise<LocalSignInState> {
  const { AUTH_MODE, API_URL, APP_URL } = env();
  if (AUTH_MODE !== 'local') return { error: 'errors.generic' };

  const email = z.email().safeParse(formData.get('email'));
  if (!email.success) return { error: 'errors.email.invalid' };

  const url = new URL('/local-auth/token', API_URL);
  const res = await fetch(url, {
    method: 'POST',
    // Development only, but signed like every other server-side call (ADR 0058).
    headers: {
      'content-type': 'application/json',
      ...(await visitorHeaders({ method: 'POST', url: url.href })),
    },
    body: JSON.stringify({ email: email.data }),
    cache: 'no-store',
  });
  if (!res.ok) return { error: 'errors.generic' };
  const { idToken } = (await res.json()) as { idToken: string };

  const jar = await cookies();
  jar.set(idTokenCookie(idToken, APP_URL));
  // As /auth/callback: "Not now" to a policy ends at the next sign-in.
  jar.set(expiredCookie(cookieNames(APP_URL).policyLater, APP_URL));
  // Signed in now: the page to come back to may wait through onboarding (as /auth/callback).
  const back = safeNextPath(jar.get(cookieNames(APP_URL).nextPath)?.value);
  if (back) jar.set(nextPathCookie(back, APP_URL, 'signed-in'));
  redirect('/onboarding');
}
