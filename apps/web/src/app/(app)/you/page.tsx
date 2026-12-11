import { redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { LinkButton } from '@/components/link-button';
import { currentMe, serverApi } from '@/lib/api';
import { ProfileAvatar } from '../u/profile-avatar';
import { PageTitle } from '@/components/board';

export const metadata = { title: t('you.title') };

/** Your own profile (7.1 self view), open-to-plans (2.2) and links to people, crews and settings. */
export default async function YouPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
}) {
  const [me, { saved }] = await Promise.all([currentMe(), searchParams]);
  if (!me?.profile) redirect('/onboarding');
  const api = await serverApi();
  const [{ data: tags }, { data: self }] = await Promise.all([
    api.GET('/v1/tags'),
    // The self view of the profile carries the open-to-plans status (2.2).
    api.GET('/v1/people/{username}', { params: { path: { username: me.profile.username } } }),
  ]);
  const openToPlans = self?.openToPlans;
  const interests = (tags ?? []).filter((tag) => me.interestIds.includes(tag.id));
  const p = me.profile;

  return (
    <div className="flex flex-col gap-6">
      {saved && (
        <p
          role="status"
          className="rounded-md bg-success-surface px-4 py-3 font-semibold text-success"
        >
          {t('you.saved')}
        </p>
      )}
      <header className="flex items-center gap-4">
        <ProfileAvatar name={p.displayName} avatarUrl={p.avatarUrl} />
        <div className="flex flex-col">
          <PageTitle>{p.displayName}</PageTitle>
          <p className="text-text-muted">
            @{p.username}
            {p.pronouns && ` · ${p.pronouns}`}
            {p.neighbourhood && ` · ${p.neighbourhood}`}
          </p>
        </div>
      </header>
      {p.newToCity && (
        <span className="self-start rounded-sm border border-border-strong bg-surface-muted px-2.5 py-0.5 text-sm font-bold text-info">
          {t('you.newToCity')}
        </span>
      )}
      {p.bio && <p className="text-text">{p.bio}</p>}
      {interests.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-body text-sm font-bold text-text-muted">{t('you.interests')}</h2>
          <ul className="flex flex-wrap gap-2">
            {interests.map((tag) => (
              <li
                key={tag.id}
                className="rounded-sm border border-border-strong bg-surface-muted px-2.5 py-1 text-sm font-bold text-text"
              >
                {tag.label}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
        <h2 className="text-lg font-bold text-text">{t('openToPlans.title')}</h2>
        <p className="text-sm text-text-muted">
          {openToPlans ? t('openToPlans.yours', { text: openToPlans.text }) : t('openToPlans.body')}
        </p>
        <LinkButton href="/you/open-to-plans" tone="secondary" className="self-start">
          {t('openToPlans.title')}
        </LinkButton>
      </section>
      <nav aria-label={t('you.title')} className="flex flex-wrap gap-2">
        <LinkButton href="/you/edit" tone="secondary">
          {t('you.editProfile')}
        </LinkButton>
        <LinkButton href="/you/people" tone="secondary">
          {t('you.people')}
        </LinkButton>
        <LinkButton href="/you/crews" tone="secondary">
          {t('you.crews')}
        </LinkButton>
        <LinkButton href={`/u/${p.username}`} tone="secondary">
          @{p.username}
        </LinkButton>
        <LinkButton href="/you/settings" tone="secondary">
          {t('you.settings')}
        </LinkButton>
      </nav>
    </div>
  );
}
