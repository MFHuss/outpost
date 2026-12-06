// Screen 1.4 on a phone: three number fields rather than a date wheel, which
// is faster for a birthday decades back. The API applies the 18+ rule.
import { dateOfBirthSchema } from '@outpost/validation';

export interface DobFields {
  year: string;
  month: string;
  day: string;
}

/** `YYYY-MM-DD` and a validation error key, or the date. */
export function parseDob(f: DobFields): { ok: true; value: string } | { ok: false; error: string } {
  const year = f.year.trim();
  const month = f.month.trim().padStart(2, '0');
  const day = f.day.trim().padStart(2, '0');
  if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month) || !/^\d{2}$/.test(day)) {
    return { ok: false, error: 'errors.dateOfBirth.format' };
  }
  const parsed = dateOfBirthSchema.safeParse({ dateOfBirth: `${year}-${month}-${day}` });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'errors.dateOfBirth.format' };
  }
  return { ok: true, value: parsed.data.dateOfBirth };
}
