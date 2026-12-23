'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { t } from '@outpost/i18n';
import { Polaroid, SectionHeading } from '@/components/board';
import { LinkButton } from '@/components/link-button';
import { addBlocked, altText, showable, type Recap, type RecapGallery } from '@/lib/recap-state';

const PREVIEW = 6;

/**
 * The Photos section on the event page: up to six photos, "See all photos" and
 * "Add photos". A link that ran out is fetched again once.
 */
export function RecapPreview({
  eventId,
  slug,
  eventTitle,
  initial,
}: {
  eventId: string;
  slug: string;
  eventTitle: string;
  initial: RecapGallery;
}) {
  const [photos, setPhotos] = useState<Recap[]>(initial.items.filter(showable).slice(0, PREVIEW));
  const renewed = useRef(false);
  const [failed, setFailed] = useState(false);
  const blocked = addBlocked(initial);
  const href = `/e/${slug}/photos`;

  async function renew() {
    if (renewed.current) return setFailed(true);
    renewed.current = true;
    const res = await fetch(`/api/events/${eventId}/recaps`, { cache: 'no-store' });
    if (!res.ok) return setFailed(true);
    const fresh = (await res.json()) as RecapGallery;
    setPhotos(fresh.items.filter(showable).slice(0, PREVIEW));
  }

  return (
    <section aria-labelledby="photos-title" className="flex flex-col gap-3">
      <SectionHeading
        id="photos-title"
        action={
          photos.length > 0 && (
            <Link
              href={href}
              className="tap-link text-sm font-semibold text-accent-pressed underline-offset-4 hover:underline"
            >
              {t('recap.seeAll')}
            </Link>
          )
        }
      >
        {t('recap.title')}
      </SectionHeading>
      {!initial.open ? (
        <p className="text-text-muted">{t('recap.off')}</p>
      ) : photos.length === 0 ? (
        <p className="text-text-muted">{t('recap.empty')}</p>
      ) : (
        <ul className="grid grid-cols-3 gap-3">
          {photos.map((r) => (
            <li key={r.id}>
              <Link
                href={href}
                className="block rounded-lg outline-offset-2 focus-visible:outline-3 focus-visible:outline-info"
              >
                <Polaroid
                  src={r.url!}
                  pinKey={r.id}
                  aspect="square"
                  lazy
                  alt={altText(t, eventTitle, r)}
                  onError={() => void renew()}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="text-sm text-danger">{t('recap.loadFailed')}</p>}
      {initial.open && !blocked && (
        <LinkButton href={href} tone="secondary" className="self-start">
          {t('recap.add')}
        </LinkButton>
      )}
    </section>
  );
}
