'use client';

import type { ReactNode } from 'react';
import { Label, Meter } from 'react-aria-components';
import { t } from '@outpost/i18n';

export interface SpotsBarProps {
  taken: number;
  min: number;
  max: number;
  /**
   * Spots this viewer could take now (spots.open): waitlist offers held for
   * other people are not free, so "Full" and "N left" read this, never max - taken.
   */
  open: number;
  /**
   * threshold: paid events that happen only if the minimum commits (M3).
   * free: free events go ahead whatever the numbers, so only room is shown.
   */
  mode?: 'threshold' | 'free';
  /** Does nothing since the tear-off tabs went (ADR 0062). Removed in the clean-up (X1). */
  tearing?: boolean;
  /** No longer open to joining (over, called off, started): no "Full" or "N left" line. */
  closed?: boolean;
  /** A full event offers a waitlist. Only paid events have one; defaults to threshold mode. */
  waitlist?: boolean;
}

/** Not used since the tabs went (ADR 0062). Removed in the clean-up (X1). */
export const MAX_TABS = 12;

const NO_TEAR = { tearing: false, setTearing: (() => {}) as (on: boolean) => void };

/** Does nothing now: kept with useTearOff for the join panels until the clean-up (X1). */
export function TearOffProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** Always the same object, so an effect that depends on setTearing runs once. */
export const useTearOff = () => NO_TEAR;

/**
 * How full an event is: a sentence and a thin meter with a mark at the minimum. The
 * copy says it plainly ("6 of 8 in, it happens if 2 more join"), never as a percentage.
 */
export function SpotsBar({
  taken,
  min,
  max,
  open,
  mode = 'threshold',
  closed = false,
  waitlist = mode === 'threshold',
}: SpotsBarProps) {
  const full = open <= 0;
  const needed = Math.max(min - taken, 0);
  const happening = !closed && mode === 'threshold' && needed === 0;
  const short = !closed && !full && mode === 'threshold' && needed > 0;
  const status = closed
    ? ''
    : full
      ? t(waitlist ? 'event.full' : 'event.fullFree')
      : mode === 'free'
        ? t('event.spotsLeft', { count: open })
        : happening
          ? t('event.happening')
          : t('event.needed', { count: needed });

  return (
    <Meter
      value={taken}
      minValue={0}
      maxValue={max}
      // A meter's children aren't read out, and its default value text is a
      // percentage. Say what the status line says instead.
      valueLabel={status || t('event.spots', { count: taken, max })}
      className="flex w-full flex-col gap-2"
    >
      {({ percentage }) => (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
            <Label className="font-bold text-text">{t('event.spots', { count: taken, max })}</Label>
            <span
              className={
                happening
                  ? 'font-bold text-success'
                  : short
                    ? 'font-bold text-signal'
                    : 'text-text-muted'
              }
            >
              {status}
            </span>
          </div>
          <div className="relative h-1.5 rounded-pill bg-border forced-colors:outline">
            <div
              className={`h-full rounded-pill forced-colors:bg-[Highlight] ${happening ? 'bg-success' : 'bg-accent'}`}
              style={{ width: `${percentage}%` }}
            />
            {mode === 'threshold' && min < max && (
              <span
                aria-hidden
                className="absolute -top-1 h-3.5 w-0.5 rounded-pill bg-text forced-colors:bg-[CanvasText]"
                style={{ insetInlineStart: `calc(${(min / max) * 100}% - 1px)` }}
              />
            )}
          </div>
        </>
      )}
    </Meter>
  );
}
