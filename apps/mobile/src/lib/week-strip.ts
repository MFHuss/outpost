// What a day of the week strip shows and says. Mirrors apps/web's week-strip.tsx. The days
// themselves come from `stripDays(buildWeek(...))` in @outpost/validation.
import { t } from '@outpost/i18n';
import { formatWeekDate, type WeekStripDay } from '@outpost/validation';

export type DayMark = 'in' | 'people' | 'decision';

/** One mark a day, the first that applies. The day's label says all of them. */
export function markOf(day: WeekStripDay): DayMark | null {
  if (day.in) return 'in';
  if (day.people) return 'people';
  return day.decisions ? 'decision' : null;
}

/** The marks in use, for the key under the strip. */
export function marksIn(days: WeekStripDay[]): DayMark[] {
  const shown = new Set(days.map(markOf));
  return (['in', 'people', 'decision'] as const).filter((m) => shown.has(m));
}

export const MARK_KEY = {
  in: 'weekStrip.keyIn',
  people: 'weekStrip.keyPeople',
  decision: 'weekStrip.keyDecision',
} as const;

/** "Thursday, May 13. You're in for 1 plan. 1 go or no-go." */
export function dayLabel(day: WeekStripDay, chosen: boolean): string {
  const date = formatWeekDate(day.date, { weekday: 'long', month: 'long', day: 'numeric' });
  const said = [
    day.isToday ? `${t('weekStrip.today')}, ${date}` : date,
    chosen && t('weekStrip.selected'),
    day.in > 0 && t('weekStrip.in', { count: day.in }),
    day.people > 0 && t('weekStrip.people', { count: day.people }),
    day.decisions > 0 && t('weekStrip.decision', { count: day.decisions }),
  ].filter(Boolean);
  return said.length > 1 ? `${said.join('. ')}.` : said.join('');
}

/** A day is never narrower than Android's smallest touch target; iOS asks for 44. */
export const DAY_WIDTH = 48;
const MOST_BLEED = 12;

/**
 * How far the strip reaches into the page's margin on each side, so that seven full days fit a
 * 360-point phone. Nothing on a wider one. Below 346 points the strip scrolls.
 */
export function stripBleed(windowWidth: number, pageMargin: number): number {
  const missing = 7 * DAY_WIDTH - (windowWidth - 2 * pageMargin);
  return Math.min(Math.max(missing / 2, 0), MOST_BLEED);
}
