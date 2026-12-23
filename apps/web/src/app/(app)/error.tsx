'use client';

import { startTransition, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { reportError } from '@/lib/error-reporting';

/**
 * A page that could not load because of a failure on our side (a 5xx, a rate
 * limit, the API unreachable). It says so honestly, instead of claiming the
 * event or the list is gone or empty, and offers another go.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  // Focus lands on what happened, as it would on a new page, so a screen reader reads it first.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => reportError(error), [error]);
  // `reset` alone re-renders with the data that failed: refresh asks the server again first.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <div className="flex flex-col gap-4 py-12">
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-3xl leading-tight font-bold text-text outline-none sm:text-4xl"
      >
        {t('errors.pageFailedTitle')}
      </h1>
      <p className="text-lg text-text">{t('errors.pageFailed')}</p>
      <Button tone="secondary" className="self-start" onPress={retry}>
        {t('errors.tryAgain')}
      </Button>
    </div>
  );
}
