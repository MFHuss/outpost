import { t } from '@outpost/i18n';
import { LegalLinks } from '@/components/legal-links';
import { OnboardingShell } from '@/components/onboarding-shell';
import { signUpAsks } from '@/lib/policies';
import { AgeForm } from './age-form';

export const metadata = { title: t('onboarding.age.title') };

/** Screen 1.4, with the terms and privacy notice to accept once they are published (ADR 0052). */
export default async function AgePage() {
  return (
    <OnboardingShell
      step={{ current: 1, total: 4 }}
      title={t('onboarding.age.title')}
      body={t('onboarding.age.body')}
    >
      <AgeForm asks={await signUpAsks()} />
      <LegalLinks className="text-sm" />
    </OnboardingShell>
  );
}
