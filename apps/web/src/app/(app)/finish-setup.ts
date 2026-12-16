'use server';

import { goAndComeBack } from '@/lib/next-path';

/** The forms someone partway through sign-up is sent away from, and brought back to. */
export type SetupReturn = { to: '/create' | '/c/new'; community?: string };

/** The way back, built here so a forged argument can only ever lead to one of the two forms. */
function backPath({ to, community }: SetupReturn): string {
  if (to === '/c/new') return '/c/new';
  // The community a host chose (Create from a community page) survives the trip (G007).
  return typeof community === 'string' && /^[\w-]{1,100}$/.test(community)
    ? `/create?community=${community}`
    : '/create';
}

/** Send them to finish onboarding, then back to the form they opened (G007). */
export async function finishSetupThenReturn(back: SetupReturn) {
  await goAndComeBack('/onboarding', backPath(back));
}
