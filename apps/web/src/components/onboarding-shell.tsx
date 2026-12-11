import type { ReactNode } from 'react';
import { t } from '@outpost/i18n';
import { PageTitle, Paper } from './board';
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
          <div className="flex items-center gap-3">
            <p className="text-sm font-bold text-text-muted">{t('onboarding.step', step)}</p>
            {/* The steps as a strip of tabs: done ones filled in marker green. */}
            <span aria-hidden className="flex gap-1">
              {Array.from({ length: step.total }, (_, i) => (
                <span
                  key={i}
                  className={`h-2 w-5 rounded-sm border border-border-strong ${
                    i < step.current ? 'bg-accent' : 'bg-surface'
                  }`}
                />
              ))}
            </span>
          </div>
        )}
        <PageTitle>{title}</PageTitle>
        {body && <p className="text-lg text-text-muted">{body}</p>}
      </div>
      {/* The form sits on one straight sheet of paper (it holds controls). */}
      <Paper className="mt-8 p-5">{children}</Paper>
    </main>
  );
}
