'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { EmptyNote, paperStyles } from '@/components/board';
import { Button } from '@/components/button';
import { altText, audienceLine, mergeFresh, showable, stateLine } from '@/lib/recap-state';
import { PhotoActions } from './recap-tile';

type Mine = Schemas['MyRecapDto'];
type Page = Schemas['MyRecapsDto'];

async function fetchPage(cursor?: string): Promise<Page | null> {
  const res = await fetch(
    `/api/me/recaps${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    { cache: 'no-store' },
  );
  return res.ok ? ((await res.json()) as Page) : null;
}

/**
 * Your photos and their states, even from events you can no longer open (ADR 0050).
 * Signed links last 15 minutes: a photo that fails to load fetches new links once,
 * then says it didn't load, with Try again.
 */
export function MyRecaps({ initial }: { initial: Page }) {
  const [list, setList] = useState<Mine[]>(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor ?? null);
  const [status, setStatus] = useState('');
  const renewed = useRef(new Set<string>());
  const [broken, setBroken] = useState<Set<string>>(new Set());

  async function refresh() {
    const fresh = await fetchPage();
    if (!fresh) return false;
    setList((current) => mergeFresh(current, fresh.items, !!fresh.nextCursor) as Mine[]);
    return true;
  }

  async function onImageError(id: string) {
    if (renewed.current.has(id) || !(await refresh())) {
      setBroken((b) => new Set(b).add(id));
      return;
    }
    renewed.current.add(id);
  }

  function retry(id: string) {
    renewed.current.delete(id);
    setBroken((b) => {
      const next = new Set(b);
      next.delete(id);
      return next;
    });
    void refresh();
  }

  async function loadMore() {
    if (!cursor) return;
    const page = await fetchPage(cursor);
    if (!page) return setStatus(t('errors.generic'));
    setList((current) => [
      ...current,
      ...page.items.filter((r) => !current.some((c) => c.id === r.id)),
    ]);
    setCursor(page.nextCursor ?? null);
  }

  return (
    <>
      <p role="status" className="text-sm font-medium text-text empty:hidden">
        {status}
      </p>
      {list.length === 0 ? (
        <EmptyNote>{t('recap.yourPhotosEmpty')}</EmptyNote>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {list.map((r) => {
            const title = r.event?.title ?? t('recap.eventGone');
            const line = stateLine(r);
            const audience = audienceLine(r);
            return (
              <li key={r.id} className={paperStyles('paper', 'flex min-w-0 flex-col gap-2 p-4')}>
                {r.event ? (
                  <Link
                    href={`/e/${r.event.slug}/photos`}
                    className="font-semibold break-words text-text underline-offset-4 hover:underline"
                  >
                    {title}
                  </Link>
                ) : (
                  <p className="font-semibold text-text">{title}</p>
                )}
                {showable(r) && !broken.has(r.id) && (
                  // eslint-disable-next-line @next/next/no-img-element -- a signed private link: never through the image optimizer or any cache
                  <img
                    loading="lazy"
                    decoding="async"
                    src={r.url}
                    alt={altText(t, title, { uploader: null })}
                    referrerPolicy="no-referrer"
                    onError={() => void onImageError(r.id)}
                    className="aspect-square w-full rounded-sm bg-surface-muted object-cover"
                  />
                )}
                {broken.has(r.id) && (
                  <>
                    <p className="text-sm text-text">{t('recap.loadFailed')}</p>
                    <Button tone="secondary" className="self-start" onPress={() => retry(r.id)}>
                      {t('common.retry')}
                    </Button>
                  </>
                )}
                {line && <p className="text-sm text-text">{t(line)}</p>}
                {audience && (
                  <p className="text-sm text-text-muted">
                    {audience === 'community'
                      ? t('recap.seenByCommunity', { name: r.communityFrom!.name })
                      : t('recap.seenByGuests')}
                  </p>
                )}
                <PhotoActions
                  recap={r}
                  onDone={(message) => {
                    setList((l) => l.filter((x) => x.id !== r.id));
                    setStatus(message);
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
      {cursor && (
        <Button tone="secondary" className="self-start" onPress={() => void loadMore()}>
          {t('recap.more')}
        </Button>
      )}
    </>
  );
}
