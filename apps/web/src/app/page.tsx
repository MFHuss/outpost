import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { FormError } from '@/components/fields';
import { LegalLinks } from '@/components/legal-links';
import { LinkButton } from '@/components/link-button';
import { Wordmark } from '@/components/wordmark';
import { hasSession } from '@/lib/api';
import { env } from '@/lib/env';
import { cookieNames } from '@/lib/session';

/** Screen 1.1. */
export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ signIn?: string }>;
}) {
  const { signIn } = await searchParams;
  // Anyone with a working session goes on.
  if (await hasSession()) redirect('/onboarding');
  // /auth/conflict leaves the reason in a cookie: it returns through Cognito's /logout,
  // which can only come back to this page's bare address.
  const conflict = (await cookies()).has(cookieNames(env().APP_URL).conflict);
  const error =
    signIn === 'failed'
      ? t('signIn.failed')
      : conflict
        ? t('errors.emailInUseOtherMethod')
        : undefined;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-8 pb-10">
      <Wordmark />

      <section className="mt-16 flex max-w-xl flex-col gap-5 sm:mt-24">
        <p className="font-wordmark text-lg font-semibold text-accent-pressed">
          {t('brand.tagline')}
        </p>
        <div className="flex flex-col gap-2">
          <h1 className="text-4xl leading-tight font-bold text-text sm:text-5xl">
            {t('welcome.title')}
          </h1>
          <span aria-hidden className="h-2.5 w-24 -rotate-1 rounded-pill bg-highlight" />
        </div>
        <p className="text-lg text-text-muted">{t('welcome.body')}</p>
        {/* The promise, as a sticky note on the board. Text, so it stays straight. */}
        <p className="rounded-hand bg-note px-4 py-3 text-base font-bold text-text shadow-card">
          {t('welcome.promise')}
        </p>
      </section>

      <div className="mt-10 flex max-w-sm flex-col gap-3">
        <FormError message={error} />
        <LinkButton href="/auth/sign-in" size="lg" prefetch={false}>
          {t('welcome.getStarted')}
        </LinkButton>
        <LinkButton href="/auth/sign-in" tone="secondary" size="lg" prefetch={false}>
          {t('welcome.signIn')}
        </LinkButton>
      </div>

      <div className="mt-6 flex max-w-sm flex-col gap-1 text-sm text-text-muted">
        <p>{t('welcome.legalBeforeSignUp')}</p>
        <LegalLinks />
      </div>

      <footer className="mt-auto pt-16 text-sm text-text-muted">{t('welcome.madeIn')}</footer>
    </main>
  );
}
