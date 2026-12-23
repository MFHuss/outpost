import Link from 'next/link';
import { Clock } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { formatInZone, type WeekDecision } from '@outpost/validation';
import { TIME, type Plan } from './plan';

/** A paid plan's go or no-go, on the day it is decided. The whole thing leads to the plan. */
export function Decision({
  decision: { event, at, needed },
  boxed = false,
}: {
  decision: WeekDecision<Plan>;
  /** In a column of the board there is no room beside the clock. */
  boxed?: boolean;
}) {
  const clock = (
    <span
      className={
        boxed
          ? 'text-on-signal-surface'
          : 'flex size-10 shrink-0 items-center justify-center rounded-pill bg-signal-surface text-on-signal-surface forced-colors:border'
      }
    >
      <Clock aria-hidden className="size-5" />
    </span>
  );
  return (
    <Link
      href={`/e/${event.slug}`}
      className={`group flex min-h-11 w-full text-text outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info ${
        boxed
          ? 'flex-col gap-1.5 rounded-lg bg-signal-surface p-3 forced-colors:border'
          : // The words go under the clock when they would have less than 10rem beside it.
            'flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-md'
      }`}
    >
      {clock}
      <span
        className={`flex min-w-0 flex-1 flex-col text-sm wrap-anywhere ${boxed ? '' : 'basis-40'}`}
      >
        <span className="font-bold underline-offset-4 group-hover:underline">
          {t('week.decision', {
            time: formatInZone(at, event.timezone, TIME),
            title: event.title,
          })}
        </span>
        <span className={boxed ? '' : 'text-text-muted'}>
          {needed ? t('week.decisionNeeds', { count: needed }) : t('week.decisionEnough')}
        </span>
      </span>
    </Link>
  );
}
