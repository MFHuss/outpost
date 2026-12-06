import { t } from '@outpost/i18n';
import { OnboardingShell } from '@/components/onboarding-shell';
import { serverApi } from '@/lib/api';
import { InterestsForm } from './interests-form';

export const metadata = { title: t('onboarding.interests.title') };

/** Screen 1.7. Identity interests are separate, private and optional (1.8, M4). */
export default async function InterestsPage() {
  const api = await serverApi();
  const { data } = await api.GET('/v1/tags');
  const publicTags = (data ?? []).filter((tag) =>
    ['activity', 'life_stage'].includes(tag.category),
  );
  return (
    <OnboardingShell
      step={{ current: 4, total: 4 }}
      title={t('onboarding.interests.title')}
      body={t('onboarding.interests.body')}
    >
      <InterestsForm tags={publicTags} />
    </OnboardingShell>
  );
}
