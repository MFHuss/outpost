import { t } from '@outpost/i18n';
import { LegalLinks } from '@/components/legal-links';
import { OnboardingShell } from '@/components/onboarding-shell';
import { AgeForm } from './age-form';

export const metadata = { title: t('onboarding.age.title') };

/** Screen 1.4. */
export default function AgePage() {
  return (
    <OnboardingShell
      step={{ current: 1, total: 4 }}
      title={t('onboarding.age.title')}
      body={t('onboarding.age.body')}
    >
      <AgeForm />
      <LegalLinks className="text-sm" />
    </OnboardingShell>
  );
}
