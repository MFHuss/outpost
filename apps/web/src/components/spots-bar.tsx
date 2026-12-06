'use client';

import { Label, Meter } from 'react-aria-components';
import { t } from '@outpost/i18n';

export interface SpotsBarProps {
  taken: number;
  min: number;
  max: number;
  /**
   * threshold: paid events that happen only if the minimum commits (M3).
   * free: free events go ahead whatever the numbers, so only room is shown.
   */
  mode?: 'threshold' | 'free';
}

/**
 * How full an event is, with a marker where it becomes a go. The copy says it
 * plainly ("6 of 8 in, it happens if 2 more join"), never as a percentage.
 */
export function SpotsBar({ taken, min, max, mode = 'threshold' }: SpotsBarProps) {
  const needed = Math.max(min - taken, 0);
  const full = taken >= max;
  const happening = mode === 'threshold' && needed === 0;
  const minPercent = (min / max) * 100;
  const status = full
    ? t('event.full')
    : mode === 'free'
      ? t('event.spotsLeft', { count: max - taken })
      : happening
        ? t('event.happening')
        : t('event.needed', { count: needed });

  return (
    <Meter value={taken} minValue={0} maxValue={max} className="flex w-full flex-col gap-1.5">
      {({ percentage }) => (
        <>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <Label className="font-semibold text-text">
              {t('event.spots', { count: taken, max })}
            </Label>
            <span className={happening ? 'font-semibold text-success' : 'text-text-muted'}>
              {status}
            </span>
          </div>
          <div className="relative h-2.5 rounded-pill bg-surface-muted">
            <div
              className={`h-full rounded-pill transition-[width] duration-300 ${happening ? 'bg-success' : 'bg-accent'}`}
              style={{ width: `${percentage}%` }}
            />
            {mode === 'threshold' && min < max && (
              <span
                aria-hidden
                className="absolute -top-1 h-4.5 w-0.5 rounded-pill bg-sand-900"
                style={{ left: `calc(${minPercent}% - 1px)` }}
              />
            )}
          </div>
        </>
      )}
    </Meter>
  );
}
