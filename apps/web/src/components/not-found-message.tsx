import { t } from '@outpost/i18n';
import { PageTitle } from './surfaces';
import { LinkButton } from './link-button';

/**
 * An address with nothing behind it. The staff console shows this to anyone who isn't staff, so
 * it must not say more for one address than for another.
 */
export function NotFoundMessage() {
  return (
    <div className="flex max-w-xl flex-col gap-5">
      <PageTitle>{t('notFoundPage.title')}</PageTitle>
      <p className="text-lg text-text-muted">{t('notFoundPage.body')}</p>
      {/* The welcome page, which sends a signed-in person on to Home. */}
      <LinkButton href="/" tone="secondary" prefetch={false} className="self-start">
        {t('notFoundPage.home')}
      </LinkButton>
    </div>
  );
}
