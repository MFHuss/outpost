import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/board';
import { LinkButton } from '@/components/link-button';
import { Wordmark } from '@/components/wordmark';

export const metadata = { title: t('notFoundPage.title') };

/**
 * An address with nothing behind it. The staff console shows anyone who isn't staff this very
 * page, so it must not say more for one address than for another. It reads no session.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pt-8 pb-10">
      <Wordmark />
      <div className="mt-16 flex max-w-xl flex-col gap-5 sm:mt-24">
        <PageTitle>{t('notFoundPage.title')}</PageTitle>
        <p className="text-lg text-text-muted">{t('notFoundPage.body')}</p>
        {/* The welcome page, which sends a signed-in person on to Home. */}
        <LinkButton href="/" tone="secondary" prefetch={false} className="self-start">
          {t('notFoundPage.home')}
        </LinkButton>
      </div>
    </main>
  );
}
