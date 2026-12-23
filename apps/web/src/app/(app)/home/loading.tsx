import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/surfaces';

const block = 'rounded-md bg-surface-muted forced-colors:border';

/** The shape of the week while it loads: the strip, then three days. Nothing moves. */
export default function HomeLoading() {
  return (
    <div data-page="wide" className="@container">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 @min-[74rem]:max-w-none">
        <PageTitle kicker={<span role="status">{t('common.loading')}</span>}>
          {t('week.title')}
        </PageTitle>
        <div aria-hidden className="flex gap-0.5 @min-[74rem]:gap-3.5">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className={`h-[66px] min-w-0 flex-1 @min-[74rem]:h-28 ${block}`} />
          ))}
        </div>
        <div aria-hidden className="flex flex-col gap-9 @min-[74rem]:hidden">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="grid grid-cols-[2.875rem_minmax(0,1fr)]">
              <div className={`size-9 ${block}`} />
              <div className="flex flex-col gap-2.5 border-s-2 border-border ps-3">
                <div className={`h-[150px] rounded-lg ${block}`} />
                <div className={`h-5 w-3/4 ${block}`} />
                <div className={`h-4 w-1/2 ${block}`} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
