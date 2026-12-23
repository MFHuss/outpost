import type { Schemas } from '@outpost/api-client';
import { formatInZone, seriesUpdateSchema, type SeriesUpdate } from '@outpost/validation';

/**
 * The dates a series edit left alone in one way, as "Thursday, December 17, 6:30 p.m." in
 * each event's own time zone: at their old time (`startTimeKept`: the new time was too close
 * to their start), or with their old arrival note (`arrivalNoteKept`: they show their place
 * to everyone and the series doesn't). Empty when every date took the edit.
 */
export function keptDates(
  series: Pick<Schemas['SeriesDto'], 'upcoming'>,
  ids: string[] | undefined,
): string[] {
  const kept = new Set(ids ?? []);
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
  hostNote: string;
  arrivalNote: string;
  /** One step per line. */
  dayPlan: string;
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
  // The browser sends line breaks as \r\n; what loaded has \n.
  for (const key of ['hostNote', 'arrivalNote', 'dayPlan'] as const) {
    const typed = text(formData, key).replace(/\r\n/g, '\n').trim();
    if (formData.has(key) && typed !== initial[key]) changed[key] = typed;
  }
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
