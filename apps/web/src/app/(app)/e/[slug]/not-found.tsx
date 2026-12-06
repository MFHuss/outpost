import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';

export default function EventNotFound() {
  return (
    <div className="flex flex-col gap-4 py-12">
      <p className="text-lg text-text">{t('event.notFound')}</p>
      <LinkButton href="/explore" tone="secondary" className="self-start">
        {t('home.explore')}
      </LinkButton>
    </div>
  );
}
