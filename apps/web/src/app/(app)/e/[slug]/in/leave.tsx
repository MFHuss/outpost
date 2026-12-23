'use client';

import { useRef, useTransition } from 'react';
import { t } from '@outpost/i18n';
import type { CardProvider } from '@/components/payments/card-form';
import type { Acted } from '@/components/swap-focus';
import { LeaveButton } from '../join-panel';
import { CancelSpot } from '../paid-panel';

/**
 * "I can't make it", as on the event page. Once the spot is given up the page is read again, and
 * it sends someone who isn't going to the event page.
 */
export function Leave({
  eventId,
  slug,
  provider,
}: {
  eventId: string;
  slug: string;
  /** Null on a free plan. */
  provider: CardProvider | null;
}) {
  const [pending, start] = useTransition();
  const acted = useRef<Acted>(false);
  return provider ? (
    <CancelSpot props={{ eventId, slug, provider }} actedRef={acted} />
  ) : (
    <LeaveButton
      eventId={eventId}
      slug={slug}
      label={t('event.leave')}
      pending={pending}
      start={start}
    />
  );
}
