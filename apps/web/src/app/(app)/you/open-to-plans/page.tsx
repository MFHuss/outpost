import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { currentMe, serverApi } from '@/lib/api';
import { OpenToPlansForm } from './open-to-plans-form';
import { PageTitle } from '@/components/surfaces';

export const metadata = { title: t('openToPlans.title') };

/** Screen 2.2. Only friends see it, and it disappears when it ends (social-model.md). */
export default async function OpenToPlansPage() {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');
  const api = await serverApi();
  // There's no separate read endpoint: the self view of the profile carries it.
  const { data } = await api.GET('/v1/people/{username}', {
    params: { path: { username: me.profile.username } },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageTitle>{t('openToPlans.title')}</PageTitle>
        <p className="text-text-muted">{t('openToPlans.body')}</p>
      </div>
      <OpenToPlansForm current={data?.openToPlans ?? null} />
    </div>
  );
}
