import { z } from 'zod';
import { CALGARY_NEIGHBOURHOODS } from './calgary.js';
import { singleLine, text } from './text.js';

export const BIO_MAX = 200;
export const INTERESTS_MAX = 30;

/** Screens 1.6 and 9.1. Neighbourhood is picked from the list or left empty. */
export const profileUpdateSchema = z.object({
  // Cleaned as onboarding cleans it (profileSetupSchema): names go into other
  // people's push banners and inbox rows (C021).
  displayName: z
    .string()
    .overwrite(singleLine)
    .trim()
    .min(1, 'errors.displayName.required')
    .max(40, 'errors.displayName.tooLong')
    .optional(),
  bio: text().trim().max(BIO_MAX, 'errors.bio.tooLong').optional(),
  neighbourhood: z
    .string()
    .refine((v) => v === '' || CALGARY_NEIGHBOURHOODS.includes(v), 'errors.neighbourhood.unknown')
    .optional(),
  pronouns: z.string().overwrite(singleLine).trim().max(30).optional(),
  newToCity: z.boolean().optional(),
  /** An uploaded avatar (purpose avatar), or null to remove it. */
  avatarMediaId: z.uuid().nullable().optional(),
});
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;

/** Screen 1.7. Public, non-sensitive interests only (the API checks the tags). */
export const interestsSchema = z.object({
  tagIds: z.array(z.uuid()).max(INTERESTS_MAX, 'errors.interests.tooMany'),
});
export type InterestsInput = z.infer<typeof interestsSchema>;

/** Screen 9.3. Missing keys mean "on". */
export const NOTIFICATION_KINDS = [
  'join_requests',
  'request_results',
  'event_changes',
  'reminders',
  'invites',
  'social',
  'community_events',
  'after_event',
] as const;
export const notificationSettingsSchema = z.object({
  notificationPrefs: z.partialRecord(z.enum(NOTIFICATION_KINDS), z.boolean()).optional(),
  weeklyDigestOptIn: z.boolean().optional(),
});
export type NotificationSettingsInput = z.infer<typeof notificationSettingsSchema>;
