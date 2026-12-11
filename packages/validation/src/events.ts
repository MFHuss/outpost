import { z } from 'zod';
import { singleLine } from './text.js';

export const EVENT_TITLE_MAX = 80;
/** 2,000 characters is the proposed limit (open-questions.md). */
export const EVENT_DESCRIPTION_MAX = 2000;
export const EVENT_TAGS_MAX = 8;
export const EVENT_SPOTS_MAX = 500;

export const repeatSchema = z.enum(['none', 'weekly', 'biweekly']);
export type Repeat = z.infer<typeof repeatSchema>;

export const PRIVATE_ADDRESS_MAX = 200;
export const PRIVATE_AREA_MAX = 80;

/**
 * A host's own address instead of a public venue (ADR 0019). `areaName`, `lat` and
 * `lng` describe a neighbourhood or nearby landmark: the server rounds the point to
 * about 1 km and shows only that publicly. `address` is stored encrypted.
 */
export const privatePlaceSchema = z.object({
  address: z
    .string()
    .trim()
    .min(5, 'errors.event.privateAddress')
    .max(PRIVATE_ADDRESS_MAX, 'errors.event.privateAddress'),
  areaName: z
    .string()
    .trim()
    .min(2, 'errors.event.privateArea')
    .max(PRIVATE_AREA_MAX, 'errors.event.privateArea'),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});
export type PrivatePlaceInput = z.infer<typeof privatePlaceSchema>;

const eventFields = {
  title: z
    .string()
    .overwrite(singleLine)
    .trim()
    .min(3, 'errors.event.titleShort')
    .max(EVENT_TITLE_MAX, 'errors.event.titleLong'),
  description: z.string().trim().max(EVENT_DESCRIPTION_MAX, 'errors.event.descriptionLong'),
  venueId: z.uuid('errors.event.venueRequired'),
  /** ISO 8601 with an offset, e.g. 2026-10-08T18:30:00-06:00. */
  startsAt: z.iso.datetime({ offset: true, message: 'errors.event.startsAt' }),
  durationMinutes: z.coerce
    .number()
    .int()
    .min(15, 'errors.event.duration')
    .max(24 * 60, 'errors.event.duration'),
  minSpots: z.coerce.number().int().min(1, 'errors.event.spots').max(EVENT_SPOTS_MAX),
  maxSpots: z.coerce
    .number()
    .int()
    .min(1, 'errors.event.spots')
    .max(EVENT_SPOTS_MAX, 'errors.event.spotsMax'),
  visibility: z.enum(['open', 'approval', 'invite_link']),
  locationReveal: z.enum(['public', 'after_approval']),
  tagIds: z.array(z.uuid()).max(EVENT_TAGS_MAX, 'errors.event.tooManyTags'),
  repeat: repeatSchema,
  /** Post it under a community the host runs (M4). */
  communityId: z.uuid().nullable().optional(),
  coverMediaId: z.uuid().nullable().optional(),
  /** Off by default for approval and invite-link events (social-model.md). */
  guestsCanInvite: z.boolean().optional(),
};

function spotsInOrder(v: { minSpots?: number; maxSpots?: number }) {
  return v.minSpots === undefined || v.maxSpots === undefined || v.minSpots <= v.maxSpots;
}

/** Screens 5.1 to 5.5. Payment fields join in M3. */
export const eventInputSchema = z
  .object({
    ...eventFields,
    venueId: eventFields.venueId.optional(),
    privatePlace: privatePlaceSchema.optional(),
  })
  .refine(spotsInOrder, { message: 'errors.event.minOverMax', path: ['minSpots'] })
  .refine((v) => Boolean(v.venueId) !== Boolean(v.privatePlace), {
    message: 'errors.event.venueRequired',
    path: ['venueId'],
  })
  .refine((v) => !v.privatePlace || v.repeat === 'none', {
    message: 'errors.event.privateNoRepeat',
    path: ['repeat'],
  });
export type EventInput = z.infer<typeof eventInputSchema>;

/** Screen 5.10. Every field optional; `repeat` is set only when creating. */
export const eventUpdateSchema = z
  .object({ ...eventFields, privatePlace: privatePlaceSchema })
  .omit({ repeat: true })
  .partial()
  .refine(spotsInOrder, { message: 'errors.event.minOverMax', path: ['minSpots'] })
  .refine((v) => !(v.venueId && v.privatePlace), {
    message: 'errors.event.venueRequired',
    path: ['venueId'],
  });
export type EventUpdate = z.infer<typeof eventUpdateSchema>;

export const cancelEventSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

/** Screen 4.4. */
export const joinEventSchema = z.object({
  note: z.string().trim().max(280, 'errors.join.noteLong').optional(),
  /** Needed for invite-link events. */
  invite: z.string().max(64).optional(),
});
export type JoinEventInput = z.infer<typeof joinEventSchema>;

/** Explore (3.1 to 3.4). */
export const exploreQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  tag: z.string().max(60).optional(),
  q: z.string().trim().max(100).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  radiusKm: z.coerce.number().min(1).max(100).default(15),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ExploreQuery = z.infer<typeof exploreQuerySchema>;

/**
 * Screen 5.12: change every upcoming date of a repeating event at once. Dates
 * stay on their days; `startTime` (24-hour HH:MM, local) moves the time of day.
 */
export const seriesUpdateSchema = z.object({
  title: eventFields.title.optional(),
  description: eventFields.description.optional(),
  venueId: eventFields.venueId.optional(),
  startTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'errors.event.startsAt')
    .optional(),
  durationMinutes: eventFields.durationMinutes.optional(),
  minSpots: eventFields.minSpots.optional(),
  maxSpots: eventFields.maxSpots.optional(),
  tagIds: eventFields.tagIds.optional(),
});
export type SeriesUpdate = z.infer<typeof seriesUpdateSchema>;
