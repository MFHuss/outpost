import type { ReactNode } from 'react';
import { t } from '@outpost/i18n';

/** The rest of a list, folded away. A plain disclosure, so it works before any script does. */
export function ShowMore({ count, children }: { count: number; children: ReactNode }) {
  return (
    <details className="group/more">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center rounded-md font-bold text-accent-pressed underline decoration-from-font underline-offset-4 hover:decoration-2 [&::-webkit-details-marker]:hidden">
        <span className="group-open/more:hidden">{t('week.showMore', { count })}</span>
        <span className="hidden group-open/more:inline">{t('week.showLess')}</span>
      </summary>
      {children}
    </details>
  );
}
