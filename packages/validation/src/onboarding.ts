import { z } from 'zod';
import { POLICY_DOCUMENTS, policyAcceptanceSchema } from './policies.js';
import { singleLine } from './text.js';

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
  /**
   * The policy versions the person ticked the box for (ADR 0052). Optional:
   * while nothing is published it is ignored, and older clients don't send it.
   */
  acceptedPolicies: z.array(policyAcceptanceSchema).max(POLICY_DOCUMENTS.length).optional(),
});
export type DateOfBirthInput = z.infer<typeof dateOfBirthSchema>;

/**
 * Names nobody can take, so no one can pass for Outpost staff (security review
 * 2026-12, API-14). A username that is one of these, or starts or ends with one
 * as a whole word (`outpost_team`, `help_desk`), is refused.
 */
export const RESERVED_USERNAMES = [
  'admin',
  'administrator',
  'api',
  'help',
  'mod',
  'moderator',
  'moderators',
  'official',
  'outpost',
  'root',
  'safety',
  'security',
  'staff',
  'support',
  'system',
  'team',
  'trust',
] as const;

function isReserved(username: string): boolean {
  const parts = username.split('_');
  const reserved = new Set<string>(RESERVED_USERNAMES);
  return reserved.has(parts[0]!) || reserved.has(parts[parts.length - 1]!);
}

/** Usernames appear in URLs: lowercase letters, digits and single underscores. */
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'errors.username.tooShort')
  .max(24, 'errors.username.tooLong')
  .regex(/^[a-z0-9]+(_[a-z0-9]+)*$/, 'errors.username.characters')
  .refine((v) => !isReserved(v), 'errors.username.reserved');

/** Screen 1.5. The avatar is optional until the first commit. */
export const profileSetupSchema = z.object({
  displayName: z
    .string()
    .overwrite(singleLine)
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
