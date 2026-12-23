import { z } from 'zod';
import { containsLink, singleLine, text } from './text.js';

/** A short plain-text note to or from a venue: one line, 280 characters, no links. */
const venueNote = z
  .string()
  .transform((v) => singleLine(v).trim())
  .pipe(z.string().max(280, { abort: true }))
  .refine((v) => !containsLink(v), { message: 'note_has_link' });

export const venueBookingAskSchema = z.object({
  note: venueNote.optional(),
  shareEmail: z.boolean().default(false),
});
export type VenueBookingAsk = z.infer<typeof venueBookingAskSchema>;

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const venueLinkViewSchema = z.object({ token });

export const venueLinkAnswerSchema = z.object({
  token,
  answer: z.enum(['yes', 'no']),
  reason: z.enum(['fully_booked', 'too_big', 'closed', 'other']).optional(),
  note: venueNote.optional(),
});
export type VenueLinkAnswer = z.infer<typeof venueLinkAnswerSchema>;

export const venueLinkWithdrawSchema = z.object({ token, note: venueNote.optional() });

export const venueLinkFlagSchema = z.object({
  token,
  kind: z.enum(['not_us', 'bad_request', 'stop_emails']),
});
export type VenueLinkFlag = z.infer<typeof venueLinkFlagSchema>;

export const VENDOR_CHECK_METHODS = ['phone_callback', 'in_person', 'published_email'] as const;

export const vendorCreateSchema = z.object({
  name: z
    .string()
    .transform((v) => singleLine(v).trim())
    .pipe(z.string().min(1).max(120)),
  venueIds: z.array(z.uuid()).min(1).max(20),
  contactEmail: z.email().max(254),
  checkMethod: z.enum(VENDOR_CHECK_METHODS),
  checkNote: text().trim().min(1).max(500),
});
export type VendorCreate = z.infer<typeof vendorCreateSchema>;

export const vendorUpdateSchema = z.object({
  name: z
    .string()
    .transform((v) => singleLine(v).trim())
    .pipe(z.string().min(1).max(120))
    .optional(),
  venueIds: z.array(z.uuid()).max(20).optional(),
  contactEmail: z.email().max(254).nullable().optional(),
  checkMethod: z.enum(VENDOR_CHECK_METHODS).optional(),
  checkNote: text().trim().min(1).max(500).optional(),
  status: z.enum(['active', 'paused', 'suspended']).optional(),
});
export type VendorUpdate = z.infer<typeof vendorUpdateSchema>;
