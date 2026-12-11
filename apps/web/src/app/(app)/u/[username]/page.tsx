import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { SealCheck } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { EventSummaryCard } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { ReportButton } from '@/components/report-button';
import { currentMe, errorCode, serverApi } from '@/lib/api';
import { ProfileAvatar } from '../profile-avatar';
import { BlockedActions, RelationshipActions } from './relationship-actions';
import { SectionHeading } from '@/components/board';
import { chipStyles } from '@/components/chip-styles';

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  return { title: `@${username}` };
}

const dayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Edmonton',
  month: 'long',
  day: 'numeric',
});

/**
 * Screen 7.1. The API decides what this viewer may see (social-model.md):
 * strangers get name, photo, interests and communities; friends also get plans
 * and "open to plans". Someone who blocked the viewer is simply not found.
 */
export default async function PersonPage({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const me = await currentMe();
  if (!me) redirect('/onboarding');
  const api = await serverApi();
  const { data, error } = await api.GET('/v1/people/{username}', {
    params: { path: { username } },
  });
  if (!data) {
    if (errorCode(error) === 'person_not_found') notFound();
    throw new Error('Could not load the profile');
  }
  const { person, relationship: rel, interests, communities, plans, openToPlans } = data;
  const name = person.displayName;

  const header = (
    <header className="flex items-center gap-4">
      <ProfileAvatar name={name} avatarUrl={rel.blocked ? null : person.avatarUrl} />
      <div className="flex min-w-0 flex-col">
        <h1 className="flex items-center gap-2 text-3xl font-bold text-text">
          <span className="truncate">{name}</span>
          {person.verified && !rel.blocked && (
            <SealCheck
              weight="fill"
              className="size-6 shrink-0 text-info"
              aria-label={t('people.verified')}
            />
          )}
        </h1>
        <p className="text-text-muted">
          @{person.username}
          {!rel.blocked && person.pronouns && ` · ${person.pronouns}`}
          {!rel.blocked && person.neighbourhood && ` · ${person.neighbourhood}`}
        </p>
      </div>
    </header>
  );

  // 10.2: once blocked, only the way back out is shown.
  if (rel.blocked) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <section className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card">
          <p className="font-semibold text-text">{t('people.blocked', { name })}</p>
          <p className="text-sm text-text-muted">{t('people.blockedBody')}</p>
          <BlockedActions username={person.username} />
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}

      <div className="flex flex-wrap gap-2">
        {person.newToCity && (
          <span className="rounded-sm border border-border-strong bg-surface-muted px-2.5 py-0.5 text-sm font-bold text-info">
            {t('people.newToCity')}
          </span>
        )}
        {rel.friends && (
          <span className="rounded-sm bg-success-surface px-2.5 py-0.5 text-sm font-bold text-success">
            {t('people.friends')}
          </span>
        )}
      </div>

      {rel.metAt && (
        <p className="text-sm text-text-muted">
          <Link href={`/e/${rel.metAt.eventSlug}`} className="underline-offset-4 hover:underline">
            {t('people.metAt', { title: rel.metAt.eventTitle })}
          </Link>
          {`, ${dayFmt.format(new Date(rel.metAt.date))}`}
        </p>
      )}

      {person.bio && <p className="text-text">{person.bio}</p>}

      {openToPlans && (
        <p className="rounded-md bg-note px-4 py-3 font-semibold text-text">
          {rel.self
            ? t('openToPlans.yours', { text: openToPlans.text })
            : t('people.openToPlans', { text: openToPlans.text })}
        </p>
      )}

      {rel.self ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text-muted">{t('people.you')}</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/you/edit" tone="secondary">
              {t('you.editProfile')}
            </LinkButton>
            <LinkButton href="/you" tone="secondary">
              {t('you.title')}
            </LinkButton>
          </div>
        </div>
      ) : (
        <RelationshipActions
          username={person.username}
          name={name}
          saved={rel.saved}
          invitesMuted={rel.invitesMuted}
          savedMe={rel.savedMe}
          friends={rel.friends}
        />
      )}

      {interests.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-body text-sm font-bold text-text-muted">{t('people.interests')}</h2>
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

      {communities.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-body text-sm font-bold text-text-muted">{t('people.communities')}</h2>
          <ul className="flex flex-wrap gap-2">
            {communities.map((c) => (
              <li key={c.slug}>
                <Link
                  href={`/c/${c.slug}`}
                  className={chipStyles(false)}
                >
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionHeading>{t('people.plans')}</SectionHeading>
        {plans.length === 0 ? (
          <p className="text-text-muted">{t('people.noPlans')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {plans.map((e) => (
              <li key={e.id}>
                <EventSummaryCard event={e} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 10.1: reports need the person's id, which PersonDetailDto doesn't carry yet. */}
      {!rel.self && (
        <ReportButton targetType="user" targetId={person.id} label={t('people.report', { name })} />
      )}
    </div>
  );
}
