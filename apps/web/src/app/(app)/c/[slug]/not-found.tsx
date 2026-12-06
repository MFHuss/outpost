import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';

export default function CommunityNotFound() {
  return (
    <div className="flex flex-col gap-4 py-12">
      <p className="text-lg text-text">{t('community.notFound')}</p>
      <LinkButton href="/c" tone="secondary" className="self-start">
        {t('home.findCommunities')}
      </LinkButton>
    </div>
  );
}
