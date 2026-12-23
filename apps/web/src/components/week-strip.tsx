import { t } from '@outpost/i18n';
import { formatWeekDate, type WeekStripDay } from '@outpost/validation';

type Mark = 'in' | 'people' | 'decision';

/** One mark a day, the first that applies. The link's words say all of them. */
function markOf(day: WeekStripDay): Mark | null {
  if (day.in) return 'in';
  if (day.people) return 'people';
  return day.decisions ? 'decision' : null;
}

const KEY = {
  in: 'weekStrip.keyIn',
  people: 'weekStrip.keyPeople',
  decision: 'weekStrip.keyDecision',
} as const;

/** They differ in shape, not only in colour: a dot, a ring, a diamond. */
const SHAPE = {
  in: 'rounded-pill forced-colors:bg-[CanvasText]',
  people: 'rounded-pill border-2',
  decision: 'rotate-45 scale-90 forced-colors:bg-[CanvasText]',
};
const COLOUR = {
  in: 'bg-accent',
  people: 'border-signal-line',
  decision: 'bg-signal-line',
};
const COLOUR_ON_CHOSEN = {
  in: 'bg-on-accent',
  people: 'border-on-accent',
  decision: 'bg-on-accent',
};

function MarkShape({ mark, chosen = false }: { mark: Mark; chosen?: boolean }) {
  return (
    <span
      aria-hidden
      className={`size-2 shrink-0 ${SHAPE[mark]} ${(chosen ? COLOUR_ON_CHOSEN : COLOUR)[mark]}`}
    />
  );
}

/** What the link says after the "Thu 13" everyone sees, so its name starts with those words. */
function restOf(day: WeekStripDay, chosen: boolean): string {
  return [
    day.isToday && t('weekStrip.today'),
    chosen && t('weekStrip.selected'),
    day.in > 0 && t('weekStrip.in', { count: day.in }),
    day.people > 0 && t('weekStrip.people', { count: day.people }),
    day.decisions > 0 && t('weekStrip.decision', { count: day.decisions }),
  ]
    .filter(Boolean)
    .map((said) => `. ${said}`)
    .join('');
}

/** Where a day of the strip leads by default: give the day's section this id. */
export const weekDayId = (date: string) => `day-${date}`;

/**
 * The next seven days as links, with a mark for what is on (ADR 0062). Feed it
 * `stripDays(buildWeek(...))`. Under 360 px it scrolls sideways, so a day is never
 * narrower than a finger.
 */
export function WeekStrip({
  days,
  selected,
  hrefFor = (date) => `#${weekDayId(date)}`,
  onPick,
}: {
  days: WeekStripDay[];
  /** The chosen date, on the create form. */
  selected?: string;
  hrefFor?: (date: string) => string;
  /** On a form: the days are buttons that choose one, and lead nowhere. */
  onPick?: (date: string) => void;
}) {
  const shown = new Set(days.map(markOf));
  const Day = onPick ? 'button' : 'a';
  const key = (['in', 'people', 'decision'] as const).filter((m) => shown.has(m));

  return (
    <div className="flex flex-col gap-2">
      {/* The padding, taken back by the margin, keeps the focus ring inside the scroll box, and
          `relative` the words for screen readers: they would widen the page otherwise. */}
      <ol
        aria-label={t('weekStrip.label')}
        className="relative -m-1.5 flex gap-0.5 overflow-x-auto p-1.5"
      >
        {days.map((day) => {
          const chosen = day.date === selected;
          const mark = markOf(day);
          return (
            <li key={day.date} className="flex min-w-11 flex-1">
              <Day
                {...(onPick
                  ? { type: 'button', 'aria-pressed': chosen, onClick: () => onPick(day.date) }
                  : { href: hrefFor(day.date) })}
                aria-current={day.isToday ? 'date' : chosen && !onPick ? 'true' : undefined}
                className={`flex min-h-[66px] w-full flex-col items-center gap-0.5 rounded-md border px-1 pt-2 pb-1.5 ${
                  chosen
                    ? 'border-accent bg-accent text-on-accent'
                    : day.isToday
                      ? 'border-border bg-surface-raised text-text'
                      : 'border-transparent text-text hover:bg-surface-muted'
                }`}
              >
                <span className={`text-xs font-semibold ${chosen ? '' : 'text-text-muted'}`}>
                  {formatWeekDate(day.date, { weekday: 'short' }).replace('.', '')}
                </span>{' '}
                <span className="text-lg leading-tight font-bold">
                  {formatWeekDate(day.date, { day: 'numeric' })}
                </span>
                <span className="sr-only">{restOf(day, chosen && !onPick)}</span>
                {mark && (
                  <span className="flex h-3 items-center">
                    <MarkShape mark={mark} chosen={chosen} />
                  </span>
                )}
              </Day>
            </li>
          );
        })}
      </ol>
      {key.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-text-muted">
          {key.map((m) => (
            <li key={m} className="flex items-center gap-1.5">
              <MarkShape mark={m} />
              {t(KEY[m])}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
