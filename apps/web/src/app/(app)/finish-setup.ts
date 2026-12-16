'use server';

import { goAndComeBack } from '@/lib/next-path';

/** The forms someone partway through sign-up is sent away from, and brought back to. */
export type SetupReturn = '/create' | '/c/new';
const RETURNS: SetupReturn[] = ['/create', '/c/new'];

/** Send them to finish onboarding, then back to the form they opened (G007). */
export async function finishSetupThenReturn(path: SetupReturn) {
  await goAndComeBack('/onboarding', RETURNS.includes(path) ? path : '/create');
}
