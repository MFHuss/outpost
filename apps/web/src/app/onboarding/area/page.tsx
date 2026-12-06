import { t } from '@outpost/i18n';
import { OnboardingShell } from '@/components/onboarding-shell';
import { AreaForm } from './area-form';

export const metadata = { title: t('onboarding.area.title') };

/** Screen 1.6. Location permission is never asked for here; Explore asks only when you tap "Near me". */
export default function AreaPage() {
  return (
    <OnboardingShell
      step={{ current: 3, total: 4 }}
      title={t('onboarding.area.title')}
      body={t('onboarding.area.body')}
    >
      <AreaForm />
    </OnboardingShell>
  );
}
