import { z } from 'zod';
import { containsLink, showsNothing, singleLine, text } from './text.js';
import { chatLinkField, chatLinkValue } from './chat-links.js';

export const EVENT_TITLE_MAX = 80;
/** 2,000 characters is the proposed limit (open-questions.md). */
export const EVENT_DESCRIPTION_MAX = 2000;
/** The host's three optional texts (ADR 0062). */
export const EVENT_HOST_NOTE_MAX = 80;
export const EVENT_ARRIVAL_NOTE_MAX = 280;
export const EVENT_DAY_PLAN_LINES_MAX = 6;
export const EVENT_DAY_PLAN_LINE_MAX = 60;
export const EVENT_TAGS_MAX = 8;
export const EVENT_SPOTS_MAX = 500;
/** Paid events (M3), in cents. 0 is a free event; otherwise at least $1. */
export const EVENT_PRICE_MIN_CENTS = 100;
export const EVENT_PRICE_MAX_CENTS = 100_000;
export const GO_NO_GO_HOURS_MIN = 2;
export const GO_NO_GO_HOURS_MAX = 14 * 24;
export const refundPolicySchema = z.enum(['none', 'half', 'full_until_48h']);
export type RefundPolicy = z.infer<typeof refundPolicySchema>;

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
  address: text()
    .trim()
    .min(5, 'errors.event.privateAddress')
    .max(PRIVATE_ADDRESS_MAX, 'errors.event.privateAddress'),
  areaName: text()
    .trim()
    .min(2, 'errors.event.privateArea')
    .max(PRIVATE_AREA_MAX, 'errors.event.privateArea'),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});
export type PrivatePlaceInput = z.infer<typeof privatePlaceSchema>;

/**
 * One of the host's optional texts (ADR 0062), kept as one line: line breaks
 * become spaces. Links are refused. Empty or null clears it (stored as null);
 * left out, an edit leaves it alone.
 */
function hostText(max: number, tooLong: string) {
  return (
    z
      .string()
      .overwrite(singleLine)
      .trim()
      // Stops there: text far over the limit is not read any further.
      .max(max, { error: tooLong, abort: true })
      .refine((v) => !containsLink(v), 'errors.event.noLinks')
      .nullable()
      .transform((v) => (v === null || showsNothing(v) ? null : v))
      .optional()
  );
}

// eslint-disable-next-line no-control-regex
const LINE_BREAK = /\r\n|[\n\r\u000b\u000c\u0085\u2028\u2029]/;

/** One step per line: each tidied like a title, empty ones dropped, joined by `\n`. */
function tidyLines(value: string): string {
  return value
    .split(LINE_BREAK)
    .map((line) => singleLine(line).trim())
    .filter((line) => !showsNothing(line))
    .join('\n');
}

/** "How the day goes" (ADR 0062): the same rules as `hostText`, line by line. */
const dayPlanField = z
  .string()
  .overwrite(tidyLines)
  .refine(
    (v) => {
      const lines = v.split('\n');
      return (
        lines.length <= EVENT_DAY_PLAN_LINES_MAX &&
        lines.every((line) => line.length <= EVENT_DAY_PLAN_LINE_MAX)
      );
    },
    { error: 'errors.event.dayPlanLong', abort: true },
  )
  .refine((v) => !v.split('\n').some(containsLink), 'errors.event.noLinks')
  .nullable()
  .transform((v) => v || null)
  .optional();

const eventFields = {
  title: z
    .string()
    .overwrite(singleLine)
    .trim()
    .min(3, 'errors.event.titleShort')
    .max(EVENT_TITLE_MAX, 'errors.event.titleLong'),
  description: text().trim().max(EVENT_DESCRIPTION_MAX, 'errors.event.descriptionLong'),
  /** As public as the title. */
  hostNote: hostText(EVENT_HOST_NOTE_MAX, 'errors.event.hostNoteLong'),
  /** Returned only where the exact place is (it may describe a private one, ADR 0023). */
  arrivalNote: hostText(EVENT_ARRIVAL_NOTE_MAX, 'errors.event.arrivalNoteLong'),
  /** As public as the title. */
  dayPlan: dayPlanField,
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
  // A repeated id is dropped, not stored twice (C022).
  tagIds: z
    .array(z.uuid())
    .overwrite((ids) => [...new Set(ids)])
    .max(EVENT_TAGS_MAX, 'errors.event.tooManyTags'),
  repeat: repeatSchema,
  /** Post it under a community the host runs (M4). */
  communityId: z.uuid().nullable().optional(),
  coverMediaId: z.uuid().nullable().optional(),
  /** Off by default for approval and invite-link events (social-model.md). */
  guestsCanInvite: z.boolean().optional(),
  /** Screen 5.4: the host's price per person in cents; Outpost's fee is added on top. 0 = free. */
  priceCents: z.coerce
    .number()
    .int()
    .min(0)
    .max(EVENT_PRICE_MAX_CENTS, 'errors.event.priceMax')
    .refine((v) => v === 0 || v >= EVENT_PRICE_MIN_CENTS, 'errors.event.priceMin')
    .optional(),
  refundPolicy: refundPolicySchema.optional(),
  /** Paid events: how long before the start it is decided whether it happens. Default 48. */
  goNoGoHoursBefore: z.coerce
    .number()
    .int()
    .min(GO_NO_GO_HOURS_MIN, 'errors.event.goNoGo')
    .max(GO_NO_GO_HOURS_MAX, 'errors.event.goNoGo')
    .optional(),
  /**
   * The after-event group chat (ADR 0047): shown only to people who attended, after
   * the event ends. Empty string or null clears it.
   */
  chatLink: chatLinkField('errors.event.chatLink'),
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
  })
  // M3: paid events are one-off and open or invite-link only (ADR 0030).
  .refine((v) => !v.priceCents || v.repeat === 'none', {
    message: 'errors.event.paidNoRepeat',
    path: ['repeat'],
  })
  .refine((v) => !v.priceCents || v.visibility !== 'approval', {
    message: 'errors.event.paidNoApproval',
    path: ['visibility'],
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

/** Set or clear the chat link, before or after the event (PUT /v1/events/:id/chat-link). */
// chatLink must be sent (a link, '' or null): an empty body is an error, not a clear.
export const eventChatLinkSchema = z.object({ chatLink: chatLinkValue('errors.event.chatLink') });
export type EventChatLinkInput = z.infer<typeof eventChatLinkSchema>;

/** One person's figure (a payment, a refund, a join price): far above the dearest spot. */
const cents = z.number().int().min(0).max(10_000_000);

/** The highest service fee the API accepts (`PAYMENTS_SERVICE_FEE_BPS`), in basis points. */
export const SERVICE_FEE_BPS_MAX = 5000;
/** The dearest spot: the highest host price plus the highest service fee on it. */
export const ALL_IN_PRICE_MAX_CENTS =
  EVENT_PRICE_MAX_CENTS + Math.round((EVENT_PRICE_MAX_CENTS * SERVICE_FEE_BPS_MAX) / 10_000);
/** Every spot of the largest event at the dearest price (E001). */
export const EVENT_FULL_PRICE_MAX_CENTS = EVENT_SPOTS_MAX * ALL_IN_PRICE_MAX_CENTS;

/**
 * The refund total of a host's cancel (E001). It is not one person's figure: it covers everyone
 * going, so `EVENT_FULL_PRICE_MAX_CENTS` and more. It has no upper bound at all, because each
 * cancellation still waiting for a refill adds the host's price, and leaving and a direct join
 * into the freed spot can repeat. A cap here would make such an event impossible to cancel, so
 * the only limit is a whole number of cents that JavaScript holds exactly.
 */
const totalCents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const cancelEventSchema = z.object({
  reason: text().trim().max(500).optional(),
  /**
   * Paid events, the event's host (screen 5.11): the refunds the sheet showed (people refunded
   * and the amount). When cancelling now would refund something else the cancel is refused
   * (`cancel_changed`) and nothing happens. Both or neither; omitted: no check (older clients).
   */
  expectedRefunded: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  expectedRefundCents: totalCents.optional(),
});

/**
 * Giving up a paid spot (screen 4.9): what the sheet showed, from the cancel preview. When
 * leaving now would charge or give back something else, the leave is refused (`leave_changed`)
 * and nothing changes. All three or none; omitted: no check (older clients). Query parameters,
 * as the request is a DELETE.
 */
export const leaveEventSchema = z.object({
  expectedPaidCents: queryCents().optional(),
  expectedRefundCents: queryCents().optional(),
  expectedIfRefilledCents: queryCents().optional(),
});

/**
 * Cents from a query string: digits only. `z.coerce.number()` reads `?expectedPaidCents=` (or
 * spaces) as 0, which would check the leave against a figure nobody showed.
 */
function queryCents() {
  return z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(cents);
}
export type LeaveEventInput = z.infer<typeof leaveEventSchema>;

/** Screen 4.4. */
export const joinEventSchema = z.object({
  note: text().trim().max(280, 'errors.join.noteLong').optional(),
  /** Needed for invite-link events. */
  invite: z.string().max(64).optional(),
  /** Paid events: the saved card to use (screen 4.2). Omitted: the default card. */
  paymentMethodId: z.uuid().optional(),
  /**
   * Paid events: what the screen showed when the person pressed the button.
   * `expectWaitlist` is the "Join the waitlist" button; `expectedAmountCents` is
   * the amount shown on it. When either is no longer true the join is refused
   * (`join_changed`) and nothing is charged. Omitted: no check (older clients).
   */
  expectWaitlist: z.boolean().optional(),
  expectedAmountCents: cents.optional(),
});
export type JoinEventInput = z.infer<typeof joinEventSchema>;

/** Explore (3.1 to 3.4). */
export const exploreQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  tag: text().max(60).optional(),
  q: text().trim().max(100).optional(),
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
  hostNote: eventFields.hostNote,
  arrivalNote: eventFields.arrivalNote,
  dayPlan: eventFields.dayPlan,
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
