import Link from 'next/link';
import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';
import { currentMe, serverApi } from '@/lib/api';
import { listOrThrow } from '@/lib/found-or-throw';
import { CrewEditor } from './crew-editor';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('crews.title') };

/** Screen 7.4, crew detail: who's in it, add friends, remove people, delete. */
export default async function CrewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentMe();
  if (!me) redirect('/onboarding');
  const api = await serverApi();
  const [{ data: crews }, { data: people }] = await Promise.all([
    api.GET('/v1/me/crews'),
    api.GET('/v1/me/people'),
  ]);
  const crew = listOrThrow(crews, 'your crews').find((c) => c.id === id);
  const friends = listOrThrow(people, 'your people').friends;

  if (!crew) {
    return (
      <div className="flex flex-col gap-4 py-12">
        <p className="text-lg text-text">{t('crews.notFound')}</p>
        <LinkButton href="/you/crews" tone="secondary" className="self-start">
          {t('crews.title')}
        </LinkButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link
          href="/you/crews"
          className="text-sm font-semibold text-text-muted underline-offset-4 hover:underline"
        >
          {t('crews.title')}
        </Link>
        <PageTitle>{crew.name}</PageTitle>
        <p className="text-text-muted">{t('crews.members', { count: crew.members.length })}</p>
      </div>
      <CrewEditor crew={crew} friends={friends} />
    </div>
  );
}
