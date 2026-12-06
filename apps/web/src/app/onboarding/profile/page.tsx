import { t } from '@outpost/i18n';
import { OnboardingShell } from '@/components/onboarding-shell';
import { ProfileForm } from './profile-form';

export const metadata = { title: t('onboarding.profile.title') };

/** Screen 1.5: name, username and an optional photo. */
export default function ProfilePage() {
  return (
    <OnboardingShell
      step={{ current: 2, total: 4 }}
      title={t('onboarding.profile.title')}
      body={t('onboarding.profile.body')}
    >
      <ProfileForm />
    </OnboardingShell>
  );
}
