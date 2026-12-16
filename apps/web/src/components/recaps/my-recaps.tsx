'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { EmptyNote, paperStyles } from '@/components/board';
import { altText, audienceLine, showable, stateLine } from '@/lib/recap-state';
import { PhotoActions } from './recap-tile';

type Mine = Schemas['MyRecapDto'];

/**
 * Your photos and their states, even from events you can no longer open (ADR 0050).
 * A link that ran out reloads the page once for new ones.
 */
export function MyRecaps({ items }: { items: Mine[] }) {
  const router = useRouter();
  const [list, setList] = useState(items);
  const [status, setStatus] = useState('');
  const renewed = useRef(false);

  if (list.length === 0) return <EmptyNote>{t('recap.yourPhotosEmpty')}</EmptyNote>;

  return (
    <>
      <p role="status" className="text-sm font-medium text-text empty:hidden">
        {status}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2">
        {list.map((r) => {
          const title = r.event?.title ?? t('recap.eventGone');
          const line = stateLine(r);
          const audience = audienceLine(r);
          return (
            <li key={r.id} className={paperStyles('paper', 'flex flex-col gap-2 p-4')}>
              {r.event ? (
                <Link
                  href={`/e/${r.event.slug}/photos`}
                  className="font-semibold text-text underline-offset-4 hover:underline"
                >
                  {title}
                </Link>
              ) : (
                <p className="font-semibold text-text">{title}</p>
              )}
              {showable(r) && (
                // eslint-disable-next-line @next/next/no-img-element -- a signed private link: never through the image optimizer or any cache
                <img
                  src={r.url}
                  alt={altText(t, title, { uploader: null })}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (renewed.current) return;
                    renewed.current = true;
                    router.refresh();
                  }}
                  className="aspect-square w-full rounded-sm bg-surface-muted object-cover"
                />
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
    </>
  );
}
