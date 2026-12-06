import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';
import { OnboardingShell } from '@/components/onboarding-shell';
import { WaitlistForm } from './waitlist-form';

export const metadata = { title: t('onboarding.notYet.title') };

/** Screen 1.4, under-18 branch. The account is already gone when this renders. */
export default function NotYetPage() {
  return (
    <OnboardingShell title={t('onboarding.notYet.title')} body={t('onboarding.notYet.body')}>
      <div className="flex flex-col gap-10">
        <WaitlistForm />
        <LinkButton href="/" tone="quiet" className="self-start px-0">
          {t('onboarding.notYet.back')}
        </LinkButton>
      </div>
    </OnboardingShell>
  );
}
