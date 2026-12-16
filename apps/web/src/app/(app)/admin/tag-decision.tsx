'use client';

import { useState, useTransition } from 'react';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { decideTagRequest } from './actions';
import { StaffMessageLine, type StaffMessage } from './staff-message';

/** Approve or decline one tag request, with the sign-in link when the console has locked. */
export function TagDecision({ id }: { id: string }) {
  const [message, setMessage] = useState<StaffMessage>();
  const [pending, start] = useTransition();

  const decide = (approve: boolean) =>
    start(async () => {
      const res = await decideTagRequest(id, approve);
      setMessage(
        res.error
          ? { key: res.error, error: true }
          : { key: res.message ?? 'admin.done', error: false },
      );
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button tone="secondary" isDisabled={pending} onPress={() => decide(true)}>
          {t('admin.approve')}
        </Button>
        <Button tone="quiet" isDisabled={pending} onPress={() => decide(false)}>
          {t('admin.decline')}
        </Button>
      </div>
      <StaffMessageLine message={message} />
    </div>
  );
}
