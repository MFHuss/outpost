'use client';

import { useState, useTransition } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { t, tDynamic } from '@outpost/i18n';
import { paperStyles, Polaroid } from '@/components/board';
import { Button } from '@/components/button';
import { useSwapFocus } from '@/components/swap-focus';
import {
  actionsFor,
  altText,
  audienceLine,
  CONFIRM,
  leavesGallery,
  showable,
  stateLine,
  takeDownDone,
  type PhotoAction,
  type Recap,
} from '@/lib/recap-state';

/**
 * Delete, remove or take down one photo, each behind its own question. `onDone`
 * gets what to announce and whether the photo stays in this viewer's gallery.
 */
export function PhotoActions({
  recap,
  onDone,
}: {
  recap: Recap;
  onDone: (message: string, keep: boolean) => void;
}) {
  const [confirming, setConfirming] = useState<PhotoAction>();
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const { trigger, panel } = useSwapFocus<HTMLDivElement>(!!confirming);
  const actions = actionsFor(recap);
  if (!actions.length) return null;

  const run = (action: PhotoAction) =>
    start(async () => {
      setError(undefined);
      const res =
        action === 'delete' || action === 'hostRemove'
          ? await fetch(`/api/recaps/${recap.id}`, { method: 'DELETE' })
          : await fetch(`/api/recaps/${recap.id}/take-me-out`, { method: 'POST' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { code?: string } | null;
        setError(body?.code ? tDynamic(`errors.api.${body.code}`) : t('errors.generic'));
        setConfirming(undefined);
        return;
      }
      setConfirming(undefined);
      if (action === 'delete') return onDone(t('recap.deleted'), false);
      if (action === 'hostRemove') return onDone(t('recap.hostRemoved'), false);
      const { result } = (await res.json()) as { result: 'removed' | 'held' | 'reported' };
      onDone(t(takeDownDone(result)), !leavesGallery(result));
    });

  const label: Record<PhotoAction, string> = {
    delete: t('recap.delete'),
    hostRemove: t('recap.hostRemove'),
    takeDown: t('recap.takeMeOut'),
    askReview: t('recap.takeMeOut'),
  };

  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <div
          ref={panel}
          tabIndex={-1}
          role="group"
          aria-label={label[confirming]}
          className="flex flex-col gap-2"
        >
          <p className="text-sm font-semibold text-text">{t(CONFIRM[confirming].ask)}</p>
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={pending} onPress={() => run(confirming)}>
              {t(CONFIRM[confirming].yes)}
            </Button>
            <Button tone="secondary" onPress={() => setConfirming(undefined)}>
              {t('recap.takeMeOutNo')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <Button key={a} ref={trigger} tone="secondary" onPress={() => setConfirming(a)}>
              {label[a]}
            </Button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/** One photo in the gallery: a polaroid that opens the viewer, or a slip saying its state. */
export function RecapTile({
  recap,
  eventTitle,
  index,
  count,
  broken,
  onOpen,
  onImageError,
  onRetryImage,
  onRemoved,
}: {
  recap: Recap;
  eventTitle: string;
  index: number;
  count: number;
  broken: boolean;
  onOpen: () => void;
  onImageError: () => void;
  onRetryImage: () => void;
  onRemoved: (message: string) => void;
}) {
  const line = stateLine(recap);
  const audience = audienceLine(recap);

  if (!showable(recap) || broken) {
    return (
      <div className={paperStyles('slip', 'flex h-full flex-col gap-2 p-4')}>
        <p className="text-sm text-text">
          {broken ? t('recap.loadFailed') : line ? t(line) : t('recap.loadFailed')}
        </p>
        {broken ? (
          <Button tone="secondary" className="self-start" onPress={onRetryImage}>
            {t('common.retry')}
          </Button>
        ) : (
          recap.mine && <PhotoActions recap={recap} onDone={(m) => onRemoved(m)} />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <AriaButton
        onPress={onOpen}
        aria-label={t('recap.open', { index: index + 1, count })}
        className="block w-full rounded-sm data-[focus-visible]:outline-3 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-info data-[focus-visible]:outline-solid"
      >
        <Polaroid
          src={recap.url}
          pinKey={recap.id}
          aspect="square"
          lazy
          alt={altText(t, eventTitle, recap)}
          onError={onImageError}
        />
      </AriaButton>
      {audience && (
        <p className="text-xs text-text-muted">
          {audience === 'community'
            ? t('recap.seenByCommunity', { name: recap.communityFrom!.name })
            : t('recap.seenByGuests')}
        </p>
      )}
    </div>
  );
}
