import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { OnboardingShell } from '@/components/onboarding-shell';
import { currentMe } from '@/lib/api';
import { loadPrivateInterests } from '../../(app)/you/settings/private-interests/load';
import { PrivateInterestsForm } from '../../(app)/you/settings/private-interests/private-interests-form';
import { ContinueButton } from './continue-button';

export const metadata = { title: t('privateInterests.title') };

/**
 * Screen 1.8, after public interests (1.7). Optional and skippable; it carries
 * no step number because most people won't need it.
 */
export default async function OnboardingPrivateInterestsPage() {
  if (!(await currentMe())) redirect('/onboarding');
  const { tags, current, unavailable, failed } = await loadPrivateInterests();
  const usable = !unavailable && !failed && tags.length > 0;

  return (
    <OnboardingShell title={t('privateInterests.title')} body={t('privateInterests.body')}>
      {usable ? (
        <PrivateInterestsForm tags={tags} current={current} mode="onboarding" />
      ) : (
        <div className="flex flex-col gap-6">
          {unavailable && <p className="text-text">{t('privateInterests.unavailableBody')}</p>}
          <ContinueButton />
        </div>
      )}
    </OnboardingShell>
  );
}
