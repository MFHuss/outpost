import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';

export default function CommunityNotFound() {
  return (
    <div className="flex flex-col gap-4 py-12">
      <h1 className="text-xl font-bold text-text">{t('community.notFound')}</h1>
      <LinkButton href="/c" tone="secondary" className="self-start">
        {t('home.findCommunities')}
      </LinkButton>
    </div>
  );
}
