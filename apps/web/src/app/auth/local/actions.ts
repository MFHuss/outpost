'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { visitorHeaders } from '@/lib/api';
import { env } from '@/lib/env';
import { idTokenCookie } from '@/lib/session';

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

  (await cookies()).set(idTokenCookie(idToken, APP_URL));
  redirect('/onboarding');
}
