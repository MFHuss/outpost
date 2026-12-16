'use client';

import { useState, useTransition } from 'react';
import { t, tDynamic } from '@outpost/i18n';
import { Toggle } from '@/app/(app)/you/settings/toggle';
import { setPhotosAllowed } from './photos-actions';

/** The host switch for recap photos (ADR 0050). The API answers with the event as it now stands. */
export function PhotosSwitch({
  eventId,
  slug,
  allowed,
  sensitive,
}: {
  eventId: string;
  slug: string;
  allowed: boolean;
  /** Off to start with because of the event's tags. */
  sensitive: boolean;
}) {
  const [on, setOn] = useState(allowed);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-2">
      <Toggle
        isSelected={on}
        isDisabled={pending}
        onChange={(next) =>
          start(async () => {
            setError(undefined);
            const res = await setPhotosAllowed(eventId, slug, next);
            if (res.error) setError(tDynamic(res.error));
            else setOn(res.allowed ?? next);
          })
        }
      >
        {t('recap.hostSwitch')}
      </Toggle>
      {!on && <p className="text-sm text-text-muted">{t('recap.hostSwitchOff')}</p>}
      {sensitive && !on && (
        <p className="text-sm text-text-muted">{t('recap.hostSwitchSensitive')}</p>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
