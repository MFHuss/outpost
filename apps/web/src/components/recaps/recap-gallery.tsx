'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Label, Radio, RadioGroup, Text } from 'react-aria-components';
import { Camera } from '@phosphor-icons/react';
import { t, tDynamic } from '@outpost/i18n';
import { Paper } from '@/components/board';
import { Button } from '@/components/button';
import { ReportButton } from '@/components/report-button';
import { useSwapFocus } from '@/components/swap-focus';
import { MAX_BYTES, PHOTO_TYPES, preparePhoto } from '@/lib/prepare-photo';
import {
  addBlocked,
  mergeFresh,
  POLL_FOR_MS,
  POLL_MS,
  showable,
  type Recap,
  type RecapGallery as GalleryDto,
} from '@/lib/recap-state';
import { RecapTile } from './recap-tile';
import { RecapViewer } from './recap-viewer';

export const INTRO_SEEN_KEY = 'recap_intro_seen';
/** Two uploads at a time. */
const PARALLEL = 2;

interface Upload {
  key: string;
  file: File;
  status: 'uploading' | 'failed';
  error?: string;
  /** Who it was chosen for; a retry keeps it, whatever the picker says now. */
  audience: 'guests' | 'community';
  /** Set once the file is stored and checked in, so a retry only adds it to the event. */
  mediaId?: string;
}

async function apiError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { code?: string } | null;
  return body?.code ? tDynamic(`errors.api.${body.code}`) : t('errors.generic');
}

/**
 * The event's recap photos (screen 4.14, ADR 0050): gallery, adding, viewer,
 * take-down, report and remove. Signed photo links last 15 minutes and are never
 * stored: an image that fails to load fetches the gallery once for new links.
 */
export function RecapGallery({
  eventId,
  eventTitle,
  initial,
}: {
  eventId: string;
  eventTitle: string;
  initial: GalleryDto;
}) {
  const [gallery, setGallery] = useState(initial);
  const [items, setItems] = useState<Recap[]>(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor ?? null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [viewing, setViewing] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [intro, setIntro] = useState(false);
  const [audience, setAudience] = useState<'guests' | 'community'>('guests');
  const [stillChecking, setStillChecking] = useState(false);
  /** How many of the last choice fitted, when there were more than that. */
  const [tooMany, setTooMany] = useState<number | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // Photos whose link was already renewed once; a second failure shows an error.
  const renewed = useRef(new Set<string>());
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const input = useRef<HTMLInputElement>(null);
  const { trigger, panel } = useSwapFocus<HTMLDivElement>(intro);
  const rulesId = useId();

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/events/${eventId}/recaps`, { cache: 'no-store' });
    if (!res.ok) return false;
    const fresh = (await res.json()) as GalleryDto;
    setGallery(fresh);
    setItems((current) => mergeFresh(current, fresh.items, !!fresh.nextCursor));
    return true;
  }, [eventId]);

  // While one of your photos is being checked, ask again every 3 seconds, for 2 minutes.
  const checking = items.some((r) => r.state === 'checking');
  useEffect(() => {
    if (!checking) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started >= POLL_FOR_MS) {
        clearInterval(timer);
        setStillChecking(true);
        return;
      }
      void refresh();
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      setStillChecking(false);
    };
  }, [checking, refresh]);

  const onImageError = useCallback(
    (id: string) => {
      if (renewed.current.has(id)) {
        setBroken((b) => new Set(b).add(id));
        return;
      }
      renewed.current.add(id);
      void refresh();
    },
    [refresh],
  );

  const retryImage = (id: string) => {
    renewed.current.delete(id);
    setBroken((b) => {
      const next = new Set(b);
      next.delete(id);
      return next;
    });
    void refresh();
  };

  async function loadMore() {
    if (!cursor) return;
    const res = await fetch(`/api/events/${eventId}/recaps?cursor=${encodeURIComponent(cursor)}`, {
      cache: 'no-store',
    });
    if (!res.ok) return setStatus(await apiError(res));
    const page = (await res.json()) as GalleryDto;
    setItems((current) => [
      ...current,
      ...page.items.filter((r) => !current.some((c) => c.id === r.id)),
    ]);
    setCursor(page.nextCursor ?? null);
  }

  const patch = (key: string, change: Partial<Upload> | null) =>
    setUploads((list) =>
      change === null
        ? list.filter((u) => u.key !== key)
        : list.map((u) => (u.key === key ? { ...u, ...change } : u)),
    );

  async function uploadOne(u: Upload): Promise<void> {
    const chosen = u.audience;
    patch(u.key, { status: 'uploading', error: undefined });
    let mediaId = u.mediaId;
    try {
      if (!mediaId) {
        if (!PHOTO_TYPES.includes(u.file.type)) {
          return patch(u.key, { status: 'failed', error: t('photo.wrongType') });
        }
        const blob = await preparePhoto(u.file);
        if (blob.size > MAX_BYTES)
          return patch(u.key, { status: 'failed', error: t('photo.tooBig') });
        const ticket = await fetch('/api/media', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            purpose: 'recap',
            contentType: 'image/jpeg',
            byteSize: blob.size,
          }),
        });
        if (!ticket.ok) return patch(u.key, { status: 'failed', error: await apiError(ticket) });
        const { mediaId: id, uploadUrl } = (await ticket.json()) as {
          mediaId: string;
          uploadUrl: string;
        };
        const put = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'content-type': 'image/jpeg' },
          body: blob,
        });
        if (!put.ok) throw new Error('put');
        const done = await fetch(`/api/media/${id}/complete`, { method: 'POST' });
        if (!done.ok) throw new Error('complete');
        mediaId = id;
        patch(u.key, { mediaId });
      }
      const added = await fetch(`/api/events/${eventId}/recaps`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mediaId, audience: chosen }),
      });
      if (!added.ok) return patch(u.key, { status: 'failed', error: await apiError(added) });
      const recap = (await added.json()) as Recap;
      patch(u.key, null);
      setItems((list) => [recap, ...list.filter((r) => r.id !== recap.id)]);
      setStatus(recap.state === 'checking' ? t('recap.checking') : '');
    } catch {
      patch(u.key, { status: 'failed', error: t('recap.uploadFailedWeb') });
    }
  }

  async function uploadAll(files: File[]) {
    const chosen = gallery.communityAudienceAllowed ? audience : 'guests';
    const room = Math.max(0, gallery.remaining);
    const queued: Upload[] = files
      .slice(0, room)
      .map((file, i) => ({
        key: `${Date.now()}-${i}`,
        file,
        status: 'uploading',
        audience: chosen,
      }));
    setUploads((list) => [...list, ...queued]);
    // More than there is room for: say so, rather than dropping the rest quietly.
    setTooMany(files.length > room ? room : null);
    setStatus(t('recap.uploading'));
    let next = 0;
    const worker = async () => {
      while (next < queued.length) await uploadOne(queued[next++]!);
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    await refresh();
  }

  function startAdding() {
    let seen = false;
    try {
      seen = localStorage.getItem(INTRO_SEEN_KEY) === '1';
    } catch {
      // Private mode: show the sheet each time.
    }
    if (seen) input.current?.click();
    else setIntro(true);
  }

  function choose() {
    try {
      localStorage.setItem(INTRO_SEEN_KEY, '1');
    } catch {
      // Nothing to remember it in.
    }
    setIntro(false);
    input.current?.click();
  }

  const onRemoved = (id: string, message: string, keep: boolean) => {
    if (!keep) setItems((list) => list.filter((r) => r.id !== id));
    setStatus(message);
    // The photo (and its button) may be gone: focus goes to what happened, not the page.
    // Two frames: the viewer gives focus back to its opener in a frame of its own first.
    if (!keep)
      requestAnimationFrame(() => requestAnimationFrame(() => statusRef.current?.focus()));
    if (!keep) void refresh();
  };

  const visible = items.filter(showable);
  const blocked = addBlocked(gallery);
  const viewerIndex = viewing ? visible.findIndex((r) => r.id === viewing) : -1;

  return (
    <div className="flex flex-col gap-5">
      {/* One live region for uploads, checks and take-downs. */}
      <p
        ref={statusRef}
        role="status"
        tabIndex={-1}
        className="text-sm font-medium text-text outline-none empty:hidden"
      >
        {status}
      </p>

      <Paper className="flex flex-col gap-3 p-5">
        {blocked ? (
          <p className="text-text">{t(blocked)}</p>
        ) : (
          <>
            <p id={rulesId} className="text-sm text-text">
              {t('recap.rules')}
            </p>
            {gallery.viewerIsQuiet && (
              <p className="text-sm text-text-muted">{t('recap.quietNote')}</p>
            )}
            {gallery.communityAudienceAllowed && gallery.communityName && (
              <RadioGroup
                value={audience}
                onChange={(v) => setAudience(v as typeof audience)}
                className="flex flex-col gap-2"
              >
                <Label className="text-sm font-semibold text-text">
                  {t('recap.audienceLabel')}
                </Label>
                <AudienceRadio value="guests">{t('recap.audienceGuests')}</AudienceRadio>
                <AudienceRadio value="community">
                  {t('recap.audienceCommunity', { name: gallery.communityName })}
                </AudienceRadio>
                <Text slot="description" className="text-sm text-text-muted">
                  {t('recap.audienceCommunityHelp')}
                </Text>
              </RadioGroup>
            )}
            <p className="text-sm text-text-muted">
              {t('recap.remaining', {
                count: gallery.remaining,
                date: new Date(gallery.addClosesAt).toLocaleDateString('en-CA', {
                  month: 'long',
                  day: 'numeric',
                  timeZone: 'America/Edmonton',
                }),
              })}
            </p>
            <input
              ref={input}
              type="file"
              multiple
              accept={PHOTO_TYPES.join(',')}
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length) void uploadAll(files);
              }}
            />
            {intro ? (
              <div
                ref={panel}
                tabIndex={-1}
                role="group"
                aria-labelledby={`${rulesId}-intro`}
                className="flex flex-col gap-3 rounded-hand bg-note p-4"
              >
                <p id={`${rulesId}-intro`} className="text-lg font-bold text-text">
                  {t('recap.introTitle')}
                </p>
                <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text">
                  <li>{t('recap.intro1')}</li>
                  <li>{t('recap.intro2')}</li>
                  <li>{t('recap.intro3')}</li>
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Button onPress={choose}>{t('recap.introChoose')}</Button>
                  <Button tone="quiet" onPress={() => setIntro(false)}>
                    {t('recap.introNotNow')}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                ref={trigger}
                className="self-start"
                aria-describedby={rulesId}
                onPress={startAdding}
              >
                <Camera aria-hidden className="size-5" />
                {t('recap.add')}
              </Button>
            )}
          </>
        )}
      </Paper>

      {uploads.length > 0 && (
        <ul className="flex flex-col gap-2">
          {uploads.map((u) => (
            <li key={u.key} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-medium text-text">{u.file.name}</span>
              {u.status === 'uploading' ? (
                <span className="text-text-muted">{t('recap.uploading')}</span>
              ) : (
                <>
                  <span className="font-medium text-danger">{u.error}</span>
                  <Button tone="quiet" onPress={() => void uploadOne(u)}>
                    {t('common.retry')}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {tooMany !== null && (
        <p role="alert" className="text-sm font-medium text-text">
          {t('recap.tooMany', { count: tooMany })}
        </p>
      )}

      {stillChecking && <p className="text-sm text-text-muted">{t('recap.stillChecking')}</p>}

      {items.length === 0 && uploads.length === 0 ? (
        <p className="text-text-muted">{t('recap.empty')}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {items.map((r) => (
            <li key={r.id}>
              <RecapTile
                recap={r}
                eventTitle={eventTitle}
                index={visible.indexOf(r as never)}
                count={visible.length}
                broken={broken.has(r.id)}
                onOpen={() => setViewing(r.id)}
                onImageError={() => onImageError(r.id)}
                onRetryImage={() => retryImage(r.id)}
                onRemoved={(message) => onRemoved(r.id, message, false)}
              />
            </li>
          ))}
        </ul>
      )}

      {cursor && (
        <Button tone="secondary" className="self-start" onPress={() => void loadMore()}>
          {t('recap.more')}
        </Button>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-sm text-text-muted">{t('recap.mayNotSeeAll')}</p>
        <ReportButton
          targetType="event"
          targetId={eventId}
          label={t('recap.mayNotSeeAllAction')}
          defaultReason="photo_consent"
        />
      </div>

      {viewerIndex >= 0 && (
        <RecapViewer
          photos={visible}
          index={viewerIndex}
          eventTitle={eventTitle}
          viewerIsQuiet={gallery.viewerIsQuiet}
          onIndex={(i) => setViewing(visible[i]?.id ?? null)}
          onClose={() => setViewing(null)}
          onImageError={onImageError}
          onDone={(id, message, keep) => {
            // Close first, so the message is read from the page and focus goes back.
            setViewing(null);
            onRemoved(id, message, keep);
          }}
        />
      )}
    </div>
  );
}

function AudienceRadio({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <Radio
      value={value}
      className="group flex min-h-10 cursor-pointer items-center gap-3 text-sm text-text"
    >
      <span
        aria-hidden
        className="size-5 shrink-0 rounded-pill border-2 border-border-strong group-data-[selected]:border-6 group-data-[selected]:border-accent group-data-[focus-visible]:outline-3 group-data-[focus-visible]:outline-info"
      />
      {children}
    </Radio>
  );
}
