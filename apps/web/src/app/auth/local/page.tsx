import { notFound } from 'next/navigation';
import { t } from '@outpost/i18n';
import { OnboardingShell } from '@/components/onboarding-shell';
import { env } from '@/lib/env';
import { LocalSignInForm } from './local-sign-in-form';

export const metadata = { title: t('signIn.title') };
// Depends on runtime settings (AUTH_MODE), so it can't be prerendered at build time.
export const dynamic = 'force-dynamic';

/** Screens 1.2 and 1.3 in local development. Cognito managed login replaces this in AWS. */
export default function LocalSignInPage() {
  if (env().AUTH_MODE !== 'local') notFound();
  return (
    <OnboardingShell title={t('signIn.title')} body={t('signIn.localNotice')}>
      <LocalSignInForm />
    </OnboardingShell>
  );
}
