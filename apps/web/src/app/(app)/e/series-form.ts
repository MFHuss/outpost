import type { Schemas } from '@outpost/api-client';
import { formatInZone, seriesUpdateSchema, type SeriesUpdate } from '@outpost/validation';

/**
 * The dates a series edit left at their old time (`startTimeKept`: the new time
 * was too close to their start), as "Thursday, December 17, 6:30 p.m." in each
 * event's own time zone. Empty when every date moved.
 */
export function keptTimeDates(
  series: Pick<Schemas['SeriesDto'], 'upcoming' | 'startTimeKept'>,
): string[] {
  const kept = new Set(series.startTimeKept ?? []);
  return series.upcoming
    .filter((e) => kept.has(e.id))
    .map((e) =>
      formatInZone(e.startsAtLocal, e.timezone, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    );
}

/** What the series edit form showed when it loaded. */
export interface SeriesInitial {
  title: string;
  description: string;
  venueId: string | null;
  startTime: string;
  durationMinutes: number;
  minSpots: number;
  maxSpots: number;
  tagIds: string[];
}

const text = (formData: FormData, key: string) => (formData.get(key) as string | null) ?? '';

/**
 * Read the series edit form into the body for PATCH /v1/series/{id}. Only
 * fields the host changed are sent, so a time-only edit doesn't rewrite the
 * title, venue or tags of dates a co-host may have edited one by one.
 */
export function readSeriesForm(formData: FormData, initial: SeriesInitial): SeriesUpdate {
  const next = {
    title: text(formData, 'title').trim(),
    description: text(formData, 'description').trim(),
    venueId: text(formData, 'venueId'),
    startTime: text(formData, 'startTime'),
    durationMinutes: Number(text(formData, 'durationMinutes')),
    minSpots: Number(text(formData, 'minSpots')),
    maxSpots: Number(text(formData, 'maxSpots')),
    tagIds: formData.getAll('tagIds').map(String),
  };
  const sameTags =
    next.tagIds.length === initial.tagIds.length &&
    next.tagIds.every((id) => initial.tagIds.includes(id));
  const changed: Record<string, unknown> = {};
  if (next.title !== initial.title) changed.title = next.title;
  if (next.description !== initial.description) changed.description = next.description;
  // An empty venue is sent as-is so validation asks for one.
  if (next.venueId !== (initial.venueId ?? '')) changed.venueId = next.venueId;
  if (next.startTime && next.startTime !== initial.startTime) changed.startTime = next.startTime;
  if (next.durationMinutes !== initial.durationMinutes) {
    changed.durationMinutes = next.durationMinutes;
  }
  if (next.minSpots !== initial.minSpots) changed.minSpots = next.minSpots;
  if (next.maxSpots !== initial.maxSpots) changed.maxSpots = next.maxSpots;
  if (!sameTags) changed.tagIds = next.tagIds;
  return changed as SeriesUpdate;
}

/** Validate a series edit. `empty` means nothing changed. */
export function parseSeriesForm(
  formData: FormData,
  initial: SeriesInitial,
): { ok: true; empty: boolean; body: SeriesUpdate } | { ok: false; error: string } {
  const body = readSeriesForm(formData, initial);
  // The API only checks min against max when both are sent.
  const min = body.minSpots ?? initial.minSpots;
  const max = body.maxSpots ?? initial.maxSpots;
  if (min > max) return { ok: false, error: 'errors.event.minOverMax' };
  const parsed = seriesUpdateSchema.safeParse(body);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'errors.generic' };
  return { ok: true, empty: Object.keys(parsed.data).length === 0, body: parsed.data };
}
