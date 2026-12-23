'use client';

import type { PolicyStatus } from '@outpost/validation';
import { t } from '@outpost/i18n';
import { PolicyAnswer } from '@/components/policy-answer';
import { useSwapFocus } from '@/components/swap-focus';

export function PolicyRecordPanel({
  asks,
  rows,
}: {
  asks: PolicyStatus[];
  rows: { key: string; text: string }[];
}) {
  // Once answered the form goes away: focus moves to the record that now holds the answer.
  const { panel } = useSwapFocus(asks.length === 0);
  return (
    <div className="flex flex-col gap-4 border-t border-border pt-4">
      {asks.length > 0 && (
        <section className="flex flex-col gap-4">
          <h3 className="font-body text-base font-bold text-text">{t('policies.waitingTitle')}</h3>
          <PolicyAnswer asks={asks} />
        </section>
      )}
      {rows.length > 0 && (
        <section
          ref={panel}
          tabIndex={-1}
          aria-labelledby="policy-record"
          className="flex flex-col gap-2"
        >
          <h3 id="policy-record" className="font-body text-base font-bold text-text">
            {t('policies.recordTitle')}
          </h3>
          <ul className="flex flex-col gap-1 text-sm text-text">
            {rows.map((row) => (
              <li key={row.key}>{row.text}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
