'use client';

import { useState, useTransition } from 'react';
import { CheckCircle, Hourglass } from '@phosphor-icons/react';
import { t, tDynamic } from '@outpost/i18n';
import { followCommunity, leaveCommunity, type Result } from '@/app/(app)/social-actions';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/button';
import { Checkbox } from '@/components/fields';
import { eventDay } from '@/lib/format';

/**
 * Screen 6.1: follow (optionally privately), ask to join, withdraw, leave.
 * Hosts never see this; the page shows them their host tools instead.
 */
export function Membership({
  slug,
  name,
  joinPolicy,
  role,
  privateFollow,
  askAgainFrom,
}: {
  slug: string;
  name: string;
  joinPolicy: 'open' | 'request';
  role: 'member' | 'pending' | 'none';
  privateFollow: boolean;
  /** Set when a host declined the viewer's request: asking again waits until then. */
  askAgainFrom?: string;
}) {
  const [pending, start] = useTransition();
  const [quietly, setQuietly] = useState(false);
  const [error, setError] = useState<string>();

  const run = (action: () => Promise<Result>) =>
    start(async () => {
      const res = await action();
      setError(res.error ? tDynamic(res.error) : undefined);
    });

  if (role === 'member') {
    return (
      <div className="flex flex-col gap-3">
        <p className="flex items-center gap-2 font-semibold text-success">
          <CheckCircle aria-hidden weight="fill" className="size-5" />
          {privateFollow ? t('community.followingPrivately') : t('community.following')}
        </p>
        {privateFollow && (
          <p className="text-sm text-text-muted">{t('community.privateFollowNote')}</p>
        )}
        <ActionButton
          action={leaveCommunity}
          args={[slug]}
          tone="secondary"
          className="self-start"
          confirm={t('community.leaveConfirm', { name })}
          confirmLabel={t('community.leave')}
          cancelLabel={t('report.cancel')}
        >
          {t('community.leave')}
        </ActionButton>
      </div>
    );
  }

  if (role === 'pending') {
    return (
      <div className="flex flex-col gap-3">
        <p className="flex items-center gap-2 font-semibold text-text">
          <Hourglass aria-hidden className="size-5 text-accent" />
          {t('community.requested')}
        </p>
        <p className="text-sm text-text-muted">{t('community.requestedHelp')}</p>
        <ActionButton action={leaveCommunity} args={[slug]} tone="secondary" className="self-start">
          {t('community.withdrawRequest')}
        </ActionButton>
      </div>
    );
  }

  if (joinPolicy === 'request' && askAgainFrom) {
    return (
      <p className="text-sm text-text-muted">
        {t('community.declinedHelp', { date: eventDay(askAgainFrom, 'America/Edmonton') })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Button
        size="lg"
        className="self-start"
        isDisabled={pending}
        onPress={() => run(() => followCommunity(slug, quietly))}
      >
        {joinPolicy === 'request' ? t('community.requestToJoin') : t('community.follow')}
      </Button>
      <div className="flex flex-col gap-1">
        <Checkbox isSelected={quietly} onChange={setQuietly}>
          {t('community.followPrivately')}
        </Checkbox>
        <p className="pl-9 text-sm text-text-muted">{t('community.followPrivatelyHelp')}</p>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
