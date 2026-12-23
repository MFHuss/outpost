import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { createCommunity } from '@/app/(app)/social-actions';
import { serverApi, viewerKind } from '@/lib/api';
import { FinishSetupFirst } from '../../finish-setup-first';
import { CommunityForm } from '../community-form';
import { PageTitle } from '@/components/surfaces';

export const metadata = { title: t('community.new') };

/** Screen 6.3. */
export default async function NewCommunityPage() {
  const viewer = await viewerKind();
  if (viewer === 'visitor') redirect(`/auth/sign-in?next=${encodeURIComponent('/c/new')}`);
  if (viewer === 'settingUp') {
    return (
      <div className="flex flex-col gap-6">
        <PageTitle>{t('community.new')}</PageTitle>
        <FinishSetupFirst back={{ to: '/c/new' }} />
      </div>
    );
  }
  const api = await serverApi();
  const { data: tags } = await api.GET('/v1/tags');
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageTitle>{t('community.new')}</PageTitle>
        <p className="text-text-muted">{t('community.exploreBody')}</p>
      </div>
      <CommunityForm
        tags={tags ?? []}
        action={createCommunity}
        submitLabel={t('community.create')}
        initial={{
          name: '',
          description: '',
          neighbourhood: '',
          tagIds: [],
          joinPolicy: 'open',
          memberListVisibility: 'members',
          chatLink: '',
          cover: null,
        }}
      />
    </div>
  );
}
