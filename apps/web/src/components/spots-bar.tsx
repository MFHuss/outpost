'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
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
  /** Tear the next tab off now. Defaults to the surrounding <TearOffProvider>. */
  tearing?: boolean;
  /** No longer open to joining (over, called off, started): no "Full" or "N left" line. */
  closed?: boolean;
  /** A full event offers a waitlist. Only paid events have one; defaults to threshold mode. */
  waitlist?: boolean;
}

/** Up to this many spots show as tear-off tabs; bigger events get a bar. */
export const MAX_TABS = 12;

const TearOff = createContext<{ tearing: boolean; setTearing: (on: boolean) => void }>({
  tearing: false,
  setTearing: () => {},
});

/**
 * Shares the Count me in moment between the join button and the tabs: while the
 * join is on its way, the next free tab tears off the flyer.
 */
export function TearOffProvider({ children }: { children: ReactNode }) {
  const [tearing, setTearing] = useState(false);
  return <TearOff.Provider value={{ tearing, setTearing }}>{children}</TearOff.Provider>;
}

export const useTearOff = () => useContext(TearOff);

/**
 * How full an event is. Small events are a flyer with tear-off tabs: a taken spot
 * leaves a stub, and a full flyer has no tabs left. The copy says it plainly
 * ("6 of 8 in, it happens if 2 more join"), never as a percentage.
 */
export function SpotsBar({
  taken,
  min,
  max,
  open,
  mode = 'threshold',
  tearing,
  closed = false,
  waitlist = mode === 'threshold',
}: SpotsBarProps) {
  const context = useTearOff();
  const full = open <= 0;
  const tearNow = (tearing ?? context.tearing) && !full;
  const needed = Math.max(min - taken, 0);
  const happening = !closed && mode === 'threshold' && needed === 0;
  const minPercent = (min / max) * 100;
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
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <Label className="font-bold text-text">{t('event.spots', { count: taken, max })}</Label>
            <span className={happening ? 'font-bold text-success' : 'text-text-muted'}>
              {status}
            </span>
          </div>
          {max <= MAX_TABS ? (
            <Tabs taken={taken} min={mode === 'threshold' ? min : 0} max={max} tearNow={tearNow} />
          ) : (
            <div className="relative h-3 rounded-pill border border-border-strong bg-surface-muted">
              <div
                className={`h-full rounded-pill transition-[width] duration-300 ${happening ? 'bg-success' : 'bg-accent'}`}
                style={{ width: `${percentage}%` }}
              />
              {mode === 'threshold' && min < max && (
                <span
                  aria-hidden
                  className="absolute -top-1 h-5 w-0.5 rounded-pill bg-inverse"
                  style={{ left: `calc(${minPercent}% - 1px)` }}
                />
              )}
            </div>
          )}
        </>
      )}
    </Meter>
  );
}

/**
 * The tabs along the bottom of a flyer. Decoration: the Meter above carries the
 * numbers for assistive tech. Tabs up to the minimum sit on a highlighter stroke.
 */
function Tabs({
  taken,
  min,
  max,
  tearNow,
}: {
  taken: number;
  min: number;
  max: number;
  tearNow: boolean;
}) {
  return (
    <div aria-hidden className="flex flex-col gap-1.5">
      <div className="flex h-12 items-start gap-1 border-t-2 border-dashed border-border-strong pt-0.5">
        {Array.from({ length: max }, (_, i) => {
          const gone = i < taken;
          const tearing = tearNow && i === taken;
          return (
            <span
              key={i}
              className={`flex flex-1 justify-center rounded-b-sm border border-t-0 border-border-strong bg-surface-muted ${
                gone
                  ? 'h-2 opacity-50'
                  : tearing
                    ? 'h-full origin-top motion-safe:animate-[tear-off_520ms_ease-in_forwards] motion-reduce:h-2 motion-reduce:opacity-50'
                    : 'h-full'
              }`}
            >
              {!gone && !tearing && <span className="mt-2 h-6 w-1 rounded-pill bg-accent" />}
            </span>
          );
        })}
      </div>
      {min > 1 && min < max && (
        <div className="flex">
          <span
            className="h-1 rounded-pill bg-highlight"
            style={{ width: `${(min / max) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
