import Link from 'next/link';
import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { currentMe } from '@/lib/api';
import { loadPrivateInterests } from './load';
import { PrivateInterestsForm } from './private-interests-form';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('privacy.privateInterestsLink') };

/** Screen 9.2, private identity interests: view, change, delete and withdraw consent. */
export default async function PrivateInterestsPage() {
  const me = await currentMe();
  if (!me) redirect('/onboarding');
  const { tags, current, unavailable, failed } = await loadPrivateInterests();
  if (failed) throw new Error('Could not load private interests');

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          href="/you/settings"
          className="tap-link self-start text-sm font-semibold text-text-muted underline-offset-4 hover:underline"
        >
          {t('you.settings')}
        </Link>
        <PageTitle>{t('privacy.privateInterestsLink')}</PageTitle>
        <p className="text-text-muted">{t('privateInterests.body')}</p>
      </div>
      {unavailable ? (
        <p className="rounded-hand bg-surface p-5 text-text shadow-card">
          {t('privateInterests.unavailableBody')}
        </p>
      ) : (
        <section className="rounded-hand bg-surface p-5 shadow-card">
          <PrivateInterestsForm tags={tags} current={current} mode="settings" />
        </section>
      )}
    </div>
  );
}
