import { wallTimeIn } from './time.js';

/** Launch minimum age (ADR 0007). The API enforces it during onboarding (ADR 0011). */
export const MINIMUM_AGE = 18;

/**
 * Whole years between a date of birth and a reference date, both as `YYYY-MM-DD`.
 * Plain calendar arithmetic, so time zones cannot shift someone's birthday.
 */
export function ageOn(dateOfBirth: string, today: string): number {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

/** Today's calendar date in a given IANA time zone, as `YYYY-MM-DD`. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const w = wallTimeIn(now, timeZone);
  return `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;
}
