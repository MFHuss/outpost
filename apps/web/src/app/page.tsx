import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { FormError } from '@/components/fields';
import { LinkButton } from '@/components/link-button';
import { Wordmark } from '@/components/wordmark';
import { ID_TOKEN_COOKIE } from '@/lib/session';

/** Screen 1.1. */
export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ signIn?: string }>;
}) {
  if ((await cookies()).has(ID_TOKEN_COOKIE)) redirect('/onboarding');
  const { signIn } = await searchParams;
  const error =
    signIn === 'failed'
      ? t('signIn.failed')
      : signIn === 'conflict'
        ? t('errors.emailInUseOtherMethod')
        : undefined;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-8 pb-10">
      <Wordmark />

      <section className="mt-16 flex max-w-xl flex-col gap-5 sm:mt-24">
        <p className="font-wordmark text-lg font-semibold text-accent-pressed">
          {t('brand.tagline')}
        </p>
        <h1 className="text-4xl leading-tight font-bold text-text sm:text-5xl">
          {t('welcome.title')}
        </h1>
        <p className="text-lg text-text-muted">{t('welcome.body')}</p>
        <p className="border-l-4 border-moss-600 pl-3 text-base font-medium text-text">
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

      <footer className="mt-auto pt-16 text-sm text-text-muted">{t('welcome.madeIn')}</footer>
    </main>
  );
}
