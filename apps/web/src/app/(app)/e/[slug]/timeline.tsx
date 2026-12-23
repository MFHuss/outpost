import { t } from '@outpost/i18n';
import { SectionHeading } from '@/components/surfaces';
import type { Step } from '@outpost/validation';

/** "What happens, in order": the money and the day as one list, a dot for each step. */
export function Timeline({ steps }: { steps: Step[] }) {
  if (steps.length === 0) return null;
  return (
    <section aria-labelledby="order" className="flex flex-col gap-4">
      <SectionHeading id="order">{t('eventPage.order')}</SectionHeading>
      <ol className="flex flex-col">
        {steps.map((step) => (
          <li key={step.key} className="group relative flex flex-col gap-0.5 ps-9 pb-6 last:pb-0">
            {/* The rail between this dot and the next. */}
            <span
              aria-hidden
              className="absolute start-[0.6875rem] top-5 bottom-0 border-s-2 border-border group-last:hidden"
            />
            <span
              aria-hidden
              className={`absolute start-1.5 top-1.5 size-3 rounded-pill forced-colors:border ${
                step.tone === 'money' ? 'bg-signal-line' : 'bg-accent'
              }`}
            />
            {step.when && (
              <p
                className={`text-sm font-bold ${
                  step.tone === 'money' ? 'text-signal' : 'text-accent-pressed'
                }`}
              >
                {step.when}
              </p>
            )}
            <h3
              dir="auto"
              className="text-base leading-snug font-bold text-text text-start wrap-anywhere"
            >
              {step.title}
            </h3>
            {step.body && <p className="text-base text-text-muted">{step.body}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
