'use client';

import { useTransition } from 'react';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { leaveOnboarding } from '../../(app)/you/actions';

export function ContinueButton() {
  const [pending, start] = useTransition();
  return (
    <Button size="lg" isDisabled={pending} onPress={() => start(() => leaveOnboarding())}>
      {t('privateInterests.continue')}
    </Button>
  );
}
