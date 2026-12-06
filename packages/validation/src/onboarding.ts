import { z } from 'zod';

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Screen 1.4. The 18+ rule itself is applied by the API, not here. */
export const dateOfBirthSchema = z.object({
  dateOfBirth: z
    .string()
    .regex(isoDate, 'errors.dateOfBirth.format')
    .refine(isRealDate, 'errors.dateOfBirth.format')
    .refine((v) => Number(v.slice(0, 4)) >= 1900, 'errors.dateOfBirth.format'),
});
export type DateOfBirthInput = z.infer<typeof dateOfBirthSchema>;

/** Usernames appear in URLs: lowercase letters, digits and single underscores. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'errors.username.tooShort')
  .max(24, 'errors.username.tooLong')
  .regex(/^[a-z0-9]+(_[a-z0-9]+)*$/, 'errors.username.characters');

/** Screen 1.5. The avatar is optional until the first commit. */
export const profileSetupSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'errors.displayName.required')
    .max(40, 'errors.displayName.tooLong'),
  username: usernameSchema,
});
export type ProfileSetupInput = z.infer<typeof profileSetupSchema>;

/** Screen 1.4, under-18 branch: optional email to hear when Outpost opens to them. */
export const ageWaitlistSchema = z.object({
  email: z.email('errors.email.invalid'),
  consent: z.literal(true, 'errors.consent.required'),
});
export type AgeWaitlistInput = z.infer<typeof ageWaitlistSchema>;
