'use client';

import { useTransition } from 'react';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { markAllRead } from './actions';

export function MarkAllRead() {
  const [pending, start] = useTransition();
  return (
    <Button
      tone="quiet"
      className="px-0"
      isDisabled={pending}
      onPress={() => start(() => markAllRead())}
    >
      {t('inbox.markAllRead')}
    </Button>
  );
}
