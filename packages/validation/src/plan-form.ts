// The rules of "Make a plan" (ADR 0062), shared by the web's form and the Expo app's. Pure: the
// clock is passed in, days are Calgary's, and errors are i18n keys.
import { seriesUpdateSchema } from './events.js';
import { formatInZone, zonedTimeToUtc } from './time.js';
import { buildWeek, stripDays, type WeekEvent, type WeekStripDay } from './week.js';

const CALGARY = 'America/Edmonton';

/** The start as an instant, from the form's date and time (Calgary's clock). */
export function startsAtFrom(date: string, time: string): string | undefined {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})/.exec(time);
  if (!d || !tm) return undefined;
  return zonedTimeToUtc(
    { year: +d[1]!, month: +d[2]!, day: +d[3]!, hour: +tm[1]!, minute: +tm[2]! },
    CALGARY,
  ).toISOString();
}

/** When the go/no-go falls, in words. Undefined until there is a start to count back from. */
export function goNoGoWhen(date: string, time: string, hoursBefore: number): string | undefined {
  const startsAt = startsAtFrom(date, time);
  if (!startsAt) return undefined;
  return formatInZone(new Date(Date.parse(startsAt) - hoursBefore * 3_600_000), CALGARY, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** The host's own seven days, as the form needs them. */
export interface HostWeek {
  days: WeekStripDay[];
  /** Dates with nothing of the host's own on them, a request or a waitlist place included. */
  clear: string[];
}

/**
 * The host's week from what Home returns. Without it (the call failed) the days are still
 * there to pick, with no marks and no day called clear. `editing` is the event in the form:
 * it is not a reason its own day is taken.
 */
export function hostWeek(
  home: { yours: WeekEvent[]; events: WeekEvent[] } | undefined,
  now: Date,
  editing?: string,
): HostWeek {
  const others = (list: WeekEvent[] = []) => list.filter((e) => e.id !== editing);
  const week = buildWeek({ yours: others(home?.yours), events: others(home?.events), now });
  return {
    days: stripDays(week),
    clear: home ? week.days.filter((d) => !d.mine.length).map((d) => d.date) : [],
  };
}

/** What can be said about a chosen date: clear, how many plans, or nothing (not known). */
export function dayIs(week: HostWeek, date: string): 'clear' | number | null {
  const day = week.days.find((d) => d.date === date);
  if (!day) return null;
  return day.in || (week.clear.includes(date) ? 'clear' : null);
}

/** The form's values each error is about, where that is not the one of the same name. */
const ABOUT: Record<string, string[]> = {
  startsAt: ['date', 'time'],
  venueId: ['venue'],
  privateArea: ['area'],
  minSpots: ['minSpots', 'maxSpots'],
  maxSpots: ['minSpots', 'maxSpots'],
  priceCents: ['price'],
  goNoGoHoursBefore: ['goNoGoHoursBefore', 'price'],
  // Refused for a paid event, so a new price answers it too.
  repeat: ['repeat', 'price'],
  visibility: ['visibility', 'price'],
  coverMediaId: ['cover'],
};

/** The errors whose field has changed since the values the server answered about. */
export function changedErrors(
  errors: Record<string, string> | undefined,
  sent: object,
  now: object,
): string[] {
  const a = sent as Record<string, unknown>;
  const b = now as Record<string, unknown>;
  return Object.keys(errors ?? {}).filter((k) => (ABOUT[k] ?? [k]).some((f) => a[f] !== b[f]));
}

/** Where the event is and who is shown it: the parts of the form the arrival note depends on. */
export interface PlaceChoice {
  privateMode: boolean;
  privateAddress: string;
  area: { name: string; lat?: number; lng?: number } | null;
  venue: { id: string } | null;
  locationReveal: 'public' | 'after_approval';
}

/** The exact place is shown to everyone, and so is the arrival note (ADR 0062). */
export const shownToAll = (p: PlaceChoice): boolean =>
  !p.privateMode && p.locationReveal === 'public';

/** Undefined while the place is only half filled in. */
function placeKey(p: PlaceChoice): string | undefined {
  if (!p.privateMode) return p.venue?.id;
  const address = p.privateAddress.trim();
  return address && p.area ? [address, p.area.name, p.area.lat, p.area.lng].join('|') : undefined;
}

/**
 * Whether the arrival note of an existing plan needs a second look. The form always sends
 * the note, so the API keeps it where it would otherwise clear it: the host has to be told.
 * `moved`: it was written for another place. `opened`: strangers will be able to read it.
 */
export function arrivalCheck(
  saved: PlaceChoice,
  now: PlaceChoice,
  note: string,
): { moved: boolean; opened: boolean } {
  if (!note.trim()) return { moved: false, opened: false };
  const next = placeKey(now);
  return {
    moved: next !== undefined && next !== placeKey(saved),
    opened: shownToAll(now) && !shownToAll(saved),
  };
}

/** The three texts under the API's own rules, so the form can say "too long" while typing. */
const texts = seriesUpdateSchema.pick({ hostNote: true, arrivalNote: true, dayPlan: true });

/** The "too long" error of one text, or undefined. A link is left for the server to refuse. */
export function tooLong(
  field: 'hostNote' | 'arrivalNote' | 'dayPlan',
  value: string,
): string | undefined {
  const message = texts.safeParse({ [field]: value }).error?.issues[0]?.message;
  return message?.endsWith('Long') ? message : undefined;
}

/** How many characters count toward a one-line text's limit. */
export const usedLength = (value: string): number => value.replace(/\s*\n\s*/g, ' ').trim().length;
