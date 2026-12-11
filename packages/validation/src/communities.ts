import { z } from 'zod';
import { singleLine } from './text.js';
import { CALGARY_NEIGHBOURHOODS } from './calgary.js';

export const COMMUNITY_NAME_MAX = 60;
export const COMMUNITY_DESCRIPTION_MAX = 1000;
export const ANNOUNCEMENT_MAX = 500;

/** Only chat apps people already use (social-model.md: conversation happens elsewhere). */
const chatLink = z
  .url('errors.community.chatLink')
  .max(300)
  .refine((v) => v.startsWith('https://'), 'errors.community.chatLink');

const fields = {
  name: z
    .string()
    .overwrite(singleLine)
    .trim()
    .min(3, 'errors.community.nameShort')
    .max(COMMUNITY_NAME_MAX, 'errors.community.nameLong'),
  description: z.string().trim().max(COMMUNITY_DESCRIPTION_MAX, 'errors.community.descriptionLong'),
  neighbourhood: z
    .string()
    .refine((v) => v === '' || CALGARY_NEIGHBOURHOODS.includes(v), 'errors.neighbourhood.unknown')
    .nullable()
    .optional()
    .transform((v) => v || null),
  tagIds: z.array(z.uuid()).max(6, 'errors.community.tooManyTags'),
  joinPolicy: z.enum(['open', 'request']),
  memberListVisibility: z.enum(['public', 'members', 'hidden']),
  chatLink: z
    .union([chatLink, z.literal('')])
    .nullable()
    .optional()
    .transform((v) => v || null),
  coverMediaId: z.uuid().nullable().optional(),
};

/** Screen 6.3. */
export const communityInputSchema = z.object(fields);
export type CommunityInput = z.infer<typeof communityInputSchema>;

/** Screen 6.4. */
export const communityUpdateSchema = z.object(fields).partial();
export type CommunityUpdate = z.infer<typeof communityUpdateSchema>;

/** Screen 6.5. */
export const announcementSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, 'errors.announcement.empty')
    .max(ANNOUNCEMENT_MAX, 'errors.announcement.tooLong'),
});

export const followSchema = z.object({ privateFollow: z.boolean().default(false) });
