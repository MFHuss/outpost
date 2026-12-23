import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { currentMe, serverApi } from '@/lib/api';
import { AvatarField } from './avatar-field';
import { ProfileEditForm } from './profile-edit-form';
import { PageTitle } from '@/components/surfaces';

export const metadata = { title: t('you.editProfile') };

/** Screen 9.1. The photo saves on its own as soon as it's uploaded. */
export default async function EditProfilePage() {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');
  const api = await serverApi();
  const { data } = await api.GET('/v1/tags');
  const publicTags = (data ?? []).filter((tag) =>
    ['activity', 'life_stage'].includes(tag.category),
  );
  return (
    <div className="flex flex-col gap-6">
      <PageTitle>{t('you.editProfile')}</PageTitle>
      <AvatarField profile={me.profile} />
      <ProfileEditForm profile={me.profile} interestIds={me.interestIds} tags={publicTags} />
    </div>
  );
}
