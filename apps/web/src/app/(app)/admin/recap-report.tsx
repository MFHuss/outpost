'use client';

import { useState, useTransition } from 'react';
import { t, tDynamic, type MessageKey } from '@outpost/i18n';
import type { Schemas } from '@outpost/api-client';
import { Button } from '@/components/button';
import { badgeStyles } from '@/components/chip-styles';
import { fieldBox } from '@/components/field-styles';
import { useSwapFocus } from '@/components/swap-focus';
import { shortDateTime } from '@/lib/format';
import { moderate, staffRecapPhoto } from './actions';
import { StaffMessageLine, type StaffMessage } from './staff-message';

type TakenDown = Schemas['ReportItemDto']['takenDown'][number];

/** The photo's state as staff read it. An unknown state is shown as the API gave it. */
export function photoStateText(status: string): string {
  return tDynamic(`admin.photoState.${status}`, 'admin.targetStatus').replace('{{status}}', status);
}

/**
 * "Show photo": nothing is loaded until asked for, and every view is audited.
 * The link lasts 15 minutes; it lives only in this component's state, and a
 * failed load asks for a new one.
 */
export function StaffPhoto({ recapId, hasPhoto }: { recapId: string; hasPhoto: boolean }) {
  const [url, setUrl] = useState<string>();
  const [message, setMessage] = useState<StaffMessage>();
  const [pending, start] = useTransition();
  if (!hasPhoto) return <p className="text-sm text-text-muted">{t('admin.noFile')}</p>;

  const show = () =>
    start(async () => {
      setMessage(undefined);
      const res = await staffRecapPhoto(recapId);
      if (res.error) setMessage({ key: res.error, error: true });
      else setUrl(res.url);
    });

  return (
    <div className="flex flex-col gap-2">
      {url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed private link: never through the image optimizer or any cache */}
          <img
            src={url}
            alt={t('admin.photoAlt')}
            referrerPolicy="no-referrer"
            onError={() => {
              setUrl(undefined);
              setMessage({ key: 'admin.photoFailed', error: true });
            }}
            className="max-h-80 w-full max-w-md rounded-lg bg-surface-muted object-contain"
          />
          <Button tone="quiet" className="self-start px-0" onPress={() => setUrl(undefined)}>
            {t('admin.hidePhoto')}
          </Button>
        </>
      ) : (
        <Button tone="secondary" className="self-start" isDisabled={pending} onPress={show}>
          {t('admin.showPhoto')}
        </Button>
      )}
      <StaffMessageLine message={message} />
    </div>
  );
}

/**
 * A report that stands for one person's instant take-downs on one event (ADR 0050).
 * Staff act on each photo with `recapId`; the report closes when every photo has
 * been looked at.
 */
export function CoverPhotos({
  reportId,
  targetId,
  photos,
  open,
}: {
  reportId: string;
  targetId: string;
  photos: TakenDown[];
  open: boolean;
}) {
  const left = photos.filter((p) => !p.handledAt).length;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <p className="font-semibold text-text">{t('admin.coverTitle')}</p>
      <p className="text-sm text-text">{t('admin.coverIntro')}</p>
      <p className="text-sm font-semibold text-text">
        {left ? t('admin.stillToHandle', { count: left }) : t('admin.allHandled')}
      </p>
      <ol className="flex flex-col gap-4">
        {photos.map((p, i) => (
          <li key={p.recapId} className="flex flex-col gap-2 border-t border-border pt-3">
            <p className="text-sm text-text">
              <span className="font-semibold">{`${i + 1}. `}</span>
              {p.recapId === targetId && (
                <span className={`${badgeStyles} me-2 bg-accent-surface text-accent-pressed`}>
                  {t('admin.ownPhoto')}
                </span>
              )}
              {photoStateText(p.status)} · {t('admin.takenDownAt', { when: shortDateTime(p.at) })}
              {' · '}
              {p.handledAt
                ? t('admin.handledAt', { when: shortDateTime(p.handledAt) })
                : t('admin.notHandled')}
            </p>
            <StaffPhoto recapId={p.recapId} hasPhoto={p.hasPhoto} />
            {open && !p.handledAt && <CoverPhotoActions reportId={reportId} recapId={p.recapId} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Leave one photo down, or put it back after confirming the request was abuse. */
function CoverPhotoActions({ reportId, recapId }: { reportId: string; recapId: string }) {
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<StaffMessage>();
  const [pending, start] = useTransition();
  const { trigger, panel } = useSwapFocus<HTMLDivElement>(asking);

  const run = (action: 'dismiss' | 'restore') =>
    start(async () => {
      const reason =
        note.trim() ||
        (action === 'restore' ? 'Restored with no note.' : 'Left down with no note.');
      const res = await moderate(reportId, action, reason, {
        recapId,
        confirmAbuse: action === 'restore',
      });
      setAsking(false);
      setMessage(
        res.error
          ? { key: res.error, error: true }
          : { key: (res.message ?? 'admin.done') as MessageKey, error: false },
      );
    });

  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm font-semibold text-text">
        {t('admin.reasonLabel')}
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={1000}
          className={`${fieldBox} font-normal`}
        />
      </label>
      {asking ? (
        <div
          ref={panel}
          tabIndex={-1}
          role="group"
          aria-label={t('admin.putBack')}
          className="flex flex-col gap-2"
        >
          <p className="font-semibold text-text">{t('admin.confirmAbuse')}</p>
          <p className="text-sm text-text-muted">{t('admin.coverRestoreOne')}</p>
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={pending} onPress={() => run('restore')}>
              {t('admin.confirmAbuseYes')}
            </Button>
            <Button tone="secondary" onPress={() => setAsking(false)}>
              {t('admin.keep')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button tone="secondary" isDisabled={pending} onPress={() => run('dismiss')}>
            {t('admin.leaveDown')}
          </Button>
          <Button
            ref={trigger}
            tone="secondary"
            isDisabled={pending}
            onPress={() => setAsking(true)}
          >
            {t('admin.putBack')}
          </Button>
        </div>
      )}
      <StaffMessageLine message={message} />
    </div>
  );
}
