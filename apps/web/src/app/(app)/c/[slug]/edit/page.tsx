import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { updateCommunity } from '@/app/(app)/social-actions';
import { hasSession, serverApi } from '@/lib/api';
import { CommunityForm } from '../../community-form';
import { getCommunity, isHostRole } from '../data';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('community.edit') };

/** Screen 6.4: settings. Members and requests live on the members page. */
export default async function EditCommunityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!(await hasSession())) {
    redirect(`/auth/sign-in?next=${encodeURIComponent(`/c/${slug}/edit`)}`);
  }
  const c = await getCommunity(slug);
  if (!c) notFound();
  if (!isHostRole(c.viewer.role) || c.status !== 'active') redirect(`/c/${slug}`);

  const api = await serverApi();
  const { data: tags } = await api.GET('/v1/tags');

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          href={`/c/${c.slug}`}
          className="inline-flex items-center gap-1 self-start text-sm font-semibold text-accent-pressed hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('community.backTo', { name: c.name })}
        </Link>
        <PageTitle>{t('community.edit')}</PageTitle>
      </header>
      <CommunityForm
        tags={tags ?? []}
        action={updateCommunity.bind(null, c.slug)}
        submitLabel={t('community.save')}
        chatLinkHidden={c.chatLinkHidden}
        initial={{
          name: c.name,
          description: c.description,
          neighbourhood: c.neighbourhood ?? '',
          tagIds: c.tags.map((tag) => tag.id),
          joinPolicy: c.joinPolicy,
          memberListVisibility: c.memberListVisibility,
          chatLink: c.chatLink ?? '',
          // Keep the current cover unless the host removes or replaces it.
          cover: c.coverMediaId
            ? { mediaId: c.coverMediaId, url: c.coverUrl, status: 'approved' }
            : null,
        }}
      />
    </div>
  );
}
