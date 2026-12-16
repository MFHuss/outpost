import Link from 'next/link';
import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { Button } from '@/components/button';
import { PrivacyContact } from '@/components/legal-links';
import { Wordmark } from '@/components/wordmark';
import { errorCode, hasSession, serverApi } from '@/lib/api';
import { env } from '@/lib/env';

export const metadata = { title: t('suspended.title') };

/**
 * A suspended account (OQ-14, as on mobile): the API refuses it everything with 403
 * `account_suspended`, so the signed-in pages that read the account end here through
 * /onboarding instead of an error page, and the plans, notifications, create and event manage
 * pages come straight here when their own call is refused (`redirectIfSuspended`). The new
 * community page asks the API nothing about the account and so does not (it fails when the
 * form is sent). No reason is given. What is left: the guidelines, the privacy contact when
 * one is set, and Sign out. The appeal line waits for a support address (OQ-14).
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
        <h1 className="text-3xl leading-tight font-bold text-text">{t('suspended.title')}</h1>
        <p className="text-lg text-text-muted">{t('suspended.body')}</p>
        <Link
          href="/help/guidelines"
          className="font-semibold text-accent-pressed underline underline-offset-4"
        >
          {t('suspended.guidelines')}
        </Link>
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
