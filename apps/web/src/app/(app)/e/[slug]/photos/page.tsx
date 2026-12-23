import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/surfaces';
import { RecapGallery } from '@/components/recaps/recap-gallery';
import { SignInButton } from '@/components/sign-in-button';
import { errorKey, serverApi, viewerKind } from '@/lib/api';
import { tDynamic } from '@outpost/i18n';
import { getEvent } from '../data';

type Props = { params: Promise<{ slug: string }> };

// Private to the people who were there: never indexed, never cached.
export const metadata: Metadata = { title: t('recap.title'), robots: { index: false } };
export const dynamic = 'force-dynamic';

/** Screen 4.14: the event's photos (ADR 0050). */
export default async function EventPhotosPage({ params }: Props) {
  const { slug } = await params;
  const event = await getEvent(slug);
  if (!event) notFound();

  const kind = await viewerKind();
  const back = (
    <Link
      href={`/e/${event.slug}`}
      className="tap-link text-sm font-semibold text-accent-pressed underline-offset-4 hover:underline"
    >
      {event.title}
    </Link>
  );

  if (kind !== 'member') {
    return (
      <div className="flex flex-col gap-4">
        <PageTitle kicker={back}>{t('recap.title')}</PageTitle>
        <p className="text-text">{t('errors.api.not_at_event')}</p>
        {kind === 'visitor' && (
          <SignInButton next={`/e/${event.slug}/photos`}>{t('signIn.title')}</SignInButton>
        )}
      </div>
    );
  }

  const api = await serverApi();
  const { data, error } = await api.GET('/v1/events/{id}/recaps', {
    params: { path: { id: event.id } },
  });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle kicker={back}>{t('recap.title')}</PageTitle>
      {data ? (
        <RecapGallery eventId={event.id} eventTitle={event.title} initial={data} />
      ) : (
        <p className="text-text">{tDynamic(errorKey(error))}</p>
      )}
    </div>
  );
}
