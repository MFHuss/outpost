'use client';

import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { CaretLeft, CaretRight, X } from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { ReportButton } from '@/components/report-button';
import { altText, audienceLine, type Recap } from '@/lib/recap-state';
import { PhotoActions } from './recap-tile';

/**
 * One photo at a time, full size. React Aria's dialog keeps focus inside, closes
 * on Escape and gives focus back to the photo that opened it. Arrow keys move.
 */
export function RecapViewer({
  photos,
  index,
  eventTitle,
  viewerIsQuiet,
  onIndex,
  onClose,
  onImageError,
  onDone,
}: {
  photos: (Recap & { url: string })[];
  index: number;
  eventTitle: string;
  viewerIsQuiet: boolean;
  onIndex: (i: number) => void;
  onClose: () => void;
  onImageError: (id: string) => void;
  onDone: (id: string, message: string, keep: boolean) => void;
}) {
  const photo = photos[index]!;
  const count = photos.length;
  const audience = audienceLine(photo);
  const go = (step: number) => onIndex((index + step + count) % count);

  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      // The tokens reset Tailwind's colours (no `black`), so the scrim is the ink colour by value.
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(20_16_12/0.72)] pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))]"
    >
      <Modal className="max-h-full w-full max-w-3xl overflow-y-auto rounded-lg bg-surface shadow-raised">
        <Dialog className="outline-none">
          {/* Arrow keys move between photos; the dialog itself takes no key handler. */}
          <div
            className="flex flex-col gap-3 p-4"
            onKeyDown={(e) => {
              if (count < 2) return;
              // Arrows inside the report form move the caret or the reason, not the photo.
              if ((e.target as HTMLElement).closest('form, input, textarea, [role="radiogroup"]'))
                return;
              if (e.key === 'ArrowRight') go(1);
              if (e.key === 'ArrowLeft') go(-1);
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <Heading slot="title" className="text-base font-semibold text-text">
                {t('recap.viewer', { index: index + 1, count })}
              </Heading>
              <Button tone="quiet" onPress={onClose} aria-label={t('recap.close')}>
                <X aria-hidden className="size-5" />
              </Button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- a signed private link: never through the image optimizer or any cache */}
            <img
              key={photo.id}
              src={photo.url}
              alt={altText(t, eventTitle, photo)}
              referrerPolicy="no-referrer"
              onError={() => onImageError(photo.id)}
              width={photo.width ?? undefined}
              height={photo.height ?? undefined}
              className="max-h-[65vh] w-full bg-surface-muted object-contain"
            />
            <p className="text-sm text-text">
              {photo.uploader
                ? t('recap.credit', { name: photo.uploader.displayName })
                : t('recap.anonymous')}
            </p>
            {audience && (
              <p className="text-sm text-text-muted">
                {audience === 'community'
                  ? t('recap.seenByCommunity', { name: photo.communityFrom!.name })
                  : t('recap.seenByGuests')}
              </p>
            )}
            {photo.mine && viewerIsQuiet && (
              <p className="text-sm text-text-muted">{t('recap.quietNote')}</p>
            )}
            {count > 1 && (
              <div className="grid grid-cols-2 gap-2 sm:flex">
                <Button tone="secondary" className="px-3 whitespace-nowrap" onPress={() => go(-1)}>
                  <CaretLeft aria-hidden className="size-4" />
                  {t('recap.previous')}
                </Button>
                <Button tone="secondary" className="px-3 whitespace-nowrap" onPress={() => go(1)}>
                  {t('recap.next')}
                  <CaretRight aria-hidden className="size-4" />
                </Button>
              </div>
            )}
            <PhotoActions
              key={`actions-${photo.id}`}
              recap={photo}
              onDone={(message, keep) => onDone(photo.id, message, keep)}
            />
            {photo.canReport && (
              <ReportButton
                key={`report-${photo.id}`}
                targetType="recap"
                targetId={photo.id}
                label={t('recap.reportPhoto')}
              />
            )}
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
