// The simplified mobile create flow (screens 5.1 to 5.6). Times are Calgary
// wall-clock times, whatever zone the phone is in, as on the web form.
import { eventInputSchema, zonedTimeToUtc, type EventInput } from '@outpost/validation';
import { CITY_TIME_ZONE } from './format';

export interface CreateDraft {
  title: string;
  description: string;
  venueId: string | null;
  /** Picked calendar day and clock time, read from the picker's local fields. */
  day: { year: number; month: number; day: number } | null;
  time: { hour: number; minute: number } | null;
  durationMinutes: number;
  minSpots: string;
  maxSpots: string;
  visibility: 'open' | 'approval';
  tagIds: string[];
}

export const DURATIONS = [60, 90, 120, 180] as const;

export function emptyDraft(): CreateDraft {
  return {
    title: '',
    description: '',
    venueId: null,
    day: null,
    time: null,
    durationMinutes: 120,
    minSpots: '2',
    maxSpots: '10',
    visibility: 'open',
    tagIds: [],
  };
}

export function startsAtIso(
  day: CreateDraft['day'],
  time: CreateDraft['time'],
  tz = CITY_TIME_ZONE,
): string | undefined {
  if (!day || !time) return undefined;
  return zonedTimeToUtc({ ...day, ...time }, tz).toISOString();
}

/** Parsed input for POST /v1/events, or field errors as i18n keys. */
export function toEventInput(
  d: CreateDraft,
): { ok: true; value: EventInput } | { ok: false; errors: Record<string, string> } {
  const parsed = eventInputSchema.safeParse({
    title: d.title,
    description: d.description,
    venueId: d.venueId ?? '',
    startsAt: startsAtIso(d.day, d.time),
    durationMinutes: d.durationMinutes,
    minSpots: d.minSpots,
    maxSpots: d.maxSpots,
    visibility: d.visibility,
    locationReveal: 'public',
    tagIds: d.tagIds,
    repeat: 'none',
  });
  if (parsed.success) return { ok: true, value: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? '_');
    errors[key] ??= issue.message;
  }
  return { ok: false, errors };
}
