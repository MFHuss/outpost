import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';

/** Unknown, deleted, or someone who blocked the viewer: all look the same. */
export default function PersonNotFound() {
  return (
    <div className="flex flex-col gap-4 py-12">
      <h1 className="text-xl font-bold text-text">{t('people.notFound')}</h1>
      <LinkButton href="/you/people" tone="secondary" className="self-start">
        {t('people.title')}
      </LinkButton>
    </div>
  );
}
