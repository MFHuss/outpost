import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { EventList } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { ReportButton } from '@/components/report-button';
import { currentMe, errorCode, serverApi } from '@/lib/api';
import { ProfileHeader } from '../profile-header';
import { BlockedActions, RelationshipActions } from './relationship-actions';
import { EmptyNote, Paper, SectionHeading } from '@/components/surfaces';
import { badgeStyles, chipStyles, tagStyles } from '@/components/chip-styles';

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  return { title: `@${username}` };
}

const DAY: Intl.DateTimeFormatOptions = {
  month: 'long',
  day: 'numeric',
};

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
    <ProfileHeader
      name={name}
      avatarUrl={rel.blocked ? null : person.avatarUrl}
      verified={person.verified && !rel.blocked}
    >
      @{person.username}
      {!rel.blocked && person.pronouns && ` · ${person.pronouns}`}
      {!rel.blocked && person.neighbourhood && ` · ${person.neighbourhood}`}
    </ProfileHeader>
  );

  // 10.2: once blocked, only the way back out is shown.
  if (rel.blocked) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Paper as="section" className="flex flex-col gap-3 p-5">
          <p className="font-semibold wrap-anywhere text-text">{t('people.blocked', { name })}</p>
          <p className="text-sm text-text-muted">{t('people.blockedBody')}</p>
          <BlockedActions username={person.username} />
        </Paper>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}

      {(person.newToCity || rel.friends) && (
        <div className="flex flex-wrap gap-2">
          {person.newToCity && (
            <span className={`${badgeStyles} border border-border bg-surface-muted text-text`}>
              {t('people.newToCity')}
            </span>
          )}
          {rel.friends && (
            <span className={`${badgeStyles} bg-success-surface text-success`}>
              {t('people.friends')}
            </span>
          )}
        </div>
      )}

      {rel.metAt && (
        <p className="text-sm text-text-muted">
          <Link href={`/e/${rel.metAt.eventSlug}`} className="underline-offset-4 hover:underline">
            {t('people.metAt', { title: rel.metAt.eventTitle })}
          </Link>
          {`, ${formatInZone(rel.metAt.date, 'America/Edmonton', DAY)}`}
        </p>
      )}

      {person.bio && <p className="text-text">{person.bio}</p>}

      {openToPlans && (
        <Paper as="p" tone="note" className="px-4 py-3 font-semibold wrap-anywhere">
          {rel.self
            ? t('openToPlans.yours', { text: openToPlans.text })
            : t('people.openToPlans', { text: openToPlans.text })}
        </Paper>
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
          <h2 className="text-sm font-bold text-text-muted">{t('people.interests')}</h2>
          <ul className="flex flex-wrap gap-2">
            {interests.map((tag) => (
              <li key={tag.id} className={tagStyles}>
                {tag.label}
              </li>
            ))}
          </ul>
        </section>
      )}

      {communities.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-bold text-text-muted">{t('people.communities')}</h2>
          <ul className="flex flex-wrap gap-2">
            {communities.map((c) => (
              <li key={c.slug} className="max-w-full">
                <Link
                  href={`/c/${c.slug}`}
                  className={chipStyles(false, 'max-w-full py-1 wrap-anywhere')}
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
          <EmptyNote>{t('people.noPlans')}</EmptyNote>
        ) : (
          <EventList events={plans} />
        )}
      </section>

      {/* 10.1: reports need the person's id, which PersonDetailDto doesn't carry yet. */}
      {!rel.self && (
        <ReportButton targetType="user" targetId={person.id} label={t('people.report', { name })} />
      )}
    </div>
  );
}
