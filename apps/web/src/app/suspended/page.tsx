import Link from 'next/link';
import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/surfaces';
import { Button } from '@/components/button';
import { PrivacyContact } from '@/components/legal-links';
import { AppealContact } from '@/components/support-contact';
import { Wordmark } from '@/components/wordmark';
import { errorCode, hasSession, serverApi } from '@/lib/api';
import { env } from '@/lib/env';

export const metadata = { title: t('suspended.title') };

/**
 * A suspended account (OQ-14, as on mobile): the API refuses it everything with 403
 * `account_suspended`, so the signed-in pages that read the account end here through
 * /onboarding instead of an error page, and the plans, notifications and create
 * pages come straight here when their own call is refused (`redirectIfSuspended`). The new
 * community page asks the API nothing about the account and so does not (it fails when the
 * form is sent). No reason is given. What is left: the guidelines, the appeal line and the
 * privacy contact when their addresses are set, and Sign out.
 *
 * Shown only when the API says so, so nobody else is told they are suspended.
 */
export default async function SuspendedPage() {
  if (!(await hasSession())) redirect('/');
  const api = await serverApi();
  const { error } = await api.GET('/v1/me');
  if (errorCode(error) !== 'account_suspended') redirect('/onboarding');

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-8 pb-10">
      <Wordmark />
      <section className="mt-16 flex max-w-xl flex-col gap-5 sm:mt-24">
        <PageTitle>{t('suspended.title')}</PageTitle>
        <p className="text-lg text-text-muted">{t('suspended.body')}</p>
        <Link
          href="/help/guidelines"
          className="tap-link self-start font-semibold text-accent-pressed underline underline-offset-4"
        >
          {t('suspended.guidelines')}
        </Link>
        <AppealContact email={env().SUPPORT_EMAIL} />
        <PrivacyContact email={env().PRIVACY_CONTACT_EMAIL} />
        {/* The site's own sign-out: ends the session, then the sign-in provider's. */}
        <form action="/auth/sign-out" method="post">
          <Button type="submit" size="lg">
            {t('suspended.signOut')}
          </Button>
        </form>
      </section>
    </main>
  );
}
