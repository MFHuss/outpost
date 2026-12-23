import type { ReactNode } from 'react';
import { t } from '@outpost/i18n';
import { PageTitle, Paper } from './surfaces';
import { Wordmark } from './wordmark';

/** Left-aligned single column for the sign-up steps. */
export function OnboardingShell({
  step,
  title,
  body,
  children,
}: {
  step?: { current: number; total: number };
  title: string;
  body?: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-8 pb-12">
      <Wordmark />
      <div className="mt-12 flex flex-col gap-3">
        {step && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm font-bold text-text-muted">{t('onboarding.step', step)}</p>
            {/* The same count as marks: the ones reached are green. */}
            <span aria-hidden className="flex gap-1">
              {Array.from({ length: step.total }, (_, i) => (
                <span
                  key={i}
                  className={`h-2 w-5 rounded-pill border ${
                    i < step.current ? 'border-accent bg-accent' : 'border-border-strong bg-surface'
                  }`}
                />
              ))}
            </span>
          </div>
        )}
        <PageTitle>{title}</PageTitle>
        {body && <p className="text-lg text-text-muted">{body}</p>}
      </div>
      <Paper className="mt-8 p-5">{children}</Paper>
    </main>
  );
}
