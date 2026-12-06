import type { ReactNode } from 'react';
import { t } from '@outpost/i18n';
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
          <p className="text-sm font-semibold text-text-muted">{t('onboarding.step', step)}</p>
        )}
        <h1 className="text-3xl font-bold text-text">{title}</h1>
        {body && <p className="text-lg text-text-muted">{body}</p>}
      </div>
      <div className="mt-8">{children}</div>
    </main>
  );
}
