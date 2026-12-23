import { ShieldCheck } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import type { CountLine } from '@outpost/validation';

const TONES: Record<CountLine['tone'], string> = {
  signal: 'font-bold text-signal',
  good: 'font-bold text-accent-pressed',
  plain: 'text-text-muted',
};

/**
 * What it costs and who is in, in one box. On a wide page it sits inside the join card, which
 * has the edge, so its own goes.
 */
export function SummaryBox({
  price,
  count,
  lines,
  promise,
}: {
  /** "$33 all in", or "Free". */
  price: string;
  /** "6 of 11 in" */
  count: string;
  lines: CountLine[];
  /** Say that nobody is charged unless it happens (view.ts decides when that is true). */
  promise: boolean;
}) {
  const cell = 'flex min-w-0 flex-col gap-1 wrap-anywhere';
  return (
    <div className="flex flex-col rounded-lg border border-border bg-surface px-4 py-4 @min-[58rem]:border-0 @min-[58rem]:p-0">
      <div className="grid grid-cols-1 gap-y-3 @min-[20.5rem]:grid-cols-2 @min-[58rem]:grid-cols-1 @min-[58rem]:gap-y-4">
        <div className={cell}>
          <p className="text-xl font-bold text-text @min-[58rem]:text-2xl">{price}</p>
        </div>
        <div
          className={`${cell} border-border @max-[20.5rem]:border-t @max-[20.5rem]:pt-3 @min-[20.5rem]:border-s @min-[20.5rem]:ps-4 @min-[58rem]:border-s-0 @min-[58rem]:border-t @min-[58rem]:ps-0 @min-[58rem]:pt-4`}
        >
          <p className="text-xl font-bold text-text">{count}</p>
          {lines.map((line) => (
            <p key={line.text} className={`text-sm ${TONES[line.tone]}`}>
              {line.text}
            </p>
          ))}
        </div>
      </div>
      {promise && (
        <p className="mt-3 flex items-start gap-2 border-t border-border pt-3 text-base font-semibold text-text @min-[58rem]:mt-4 @min-[58rem]:border-0 @min-[58rem]:pt-0">
          <ShieldCheck aria-hidden className="mt-px size-6 shrink-0 text-accent-pressed" />
          {t('event.chargeNotice')}
        </p>
      )}
    </div>
  );
}
