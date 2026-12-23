'use client';

import { useFormStatus } from 'react-dom';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';

/** Joins the plan (joinFromHome) and leaves Home either way, so there is nothing else to show. */
export function InToo({ title }: { title: string }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      tone="line"
      className="w-full"
      isDisabled={pending}
      aria-label={`${t('planCard.inToo')}: ${title}`}
    >
      {t('planCard.inToo')}
    </Button>
  );
}
