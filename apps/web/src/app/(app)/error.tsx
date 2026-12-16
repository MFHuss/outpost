'use client';

import { startTransition } from 'react';
import { useRouter } from 'next/navigation';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';

/**
 * A page that could not load because of a failure on our side (a 5xx, a rate
 * limit, the API unreachable). It says so honestly, instead of claiming the
 * event or the list is gone or empty, and offers another go.
 */
export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();
  // The failure was on the server, so ask it again, then re-render this segment.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <div role="alert" className="flex flex-col gap-4 py-12">
      <p className="text-lg text-text">{t('errors.pageFailed')}</p>
      <Button tone="secondary" className="self-start" onPress={retry}>
        {t('errors.tryAgain')}
      </Button>
    </div>
  );
}
