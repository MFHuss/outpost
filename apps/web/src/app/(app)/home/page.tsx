import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CheckCircle, Megaphone } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { EventList } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { PersonChip } from '@/components/person-chip';
import { currentMe, serverApi } from '@/lib/api';
import { shortDateTime } from '@/lib/format';

export const metadata = { title: t('nav.home') };

const YOURS_SHOWN = 3;

/**
 * Screen 2.1, "your people": friends' plans and your communities' events,
 * soonest first, with no ranking. The feed ends (social-model.md).
 */
export default async function HomePage() {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');

  const api = await serverApi();
  const { data: home } = await api.GET('/v1/home');
  const yours = (home?.yours ?? []).filter((e) => e.status !== 'draft');
  const events = home?.events ?? [];
  const announcements = home?.announcements ?? [];
  const open = home?.openToPlans ?? [];
  const newHere = home?.newHere ?? false;

  return (
    <div className="flex flex-col gap-10">
      <h1 className="text-3xl font-bold text-text">
        {t('home.greeting', { name: me.profile.displayName })}
      </h1>

      {newHere && (
        <section className="flex flex-col gap-4 rounded-lg bg-peach-100 p-5">
          <p className="text-base text-text">{t('home.newHere')}</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/c">{t('home.findCommunities')}</LinkButton>
            <LinkButton href="/explore" tone="secondary">
              {t('home.explore')}
            </LinkButton>
          </div>
        </section>
      )}

      {yours.length > 0 && (
        <section className="flex flex-col gap-4" aria-labelledby="yours">
          <h2 id="yours" className="text-xl font-bold text-text">
            {t('home.yourPlans')}
          </h2>
          <EventList events={yours.slice(0, YOURS_SHOWN)} />
          {yours.length > YOURS_SHOWN && (
            <Link
              href="/plans"
              className="self-start font-semibold text-accent-pressed hover:underline"
            >
              {t('home.seeYourPlans')}
            </Link>
          )}
        </section>
      )}

      {open.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="open">
          <h2 id="open" className="text-xl font-bold text-text">
            {t('home.openToPlans')}
          </h2>
          <ul className="flex flex-col gap-2">
            {open.map((o) => (
              <li
                key={o.person.username}
                className="flex flex-col gap-2 rounded-lg bg-surface p-4 shadow-card"
              >
                <Link href={`/u/${o.person.username}`} className="self-start">
                  <PersonChip
                    person={{
                      name: o.person.displayName,
                      avatarUrl: o.person.avatarUrl ?? undefined,
                    }}
                    detail={t('home.openUntil', { when: shortDateTime(o.until) })}
                  />
                </Link>
                <p className="text-base text-text">{o.text}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!newHere && (
        <section className="flex flex-col gap-4" aria-labelledby="people">
          <h2 id="people" className="text-xl font-bold text-text">
            {t('home.fromYourPeople')}
          </h2>
          {events.length ? (
            <EventList events={events} />
          ) : (
            <p className="text-text-muted">{t('home.nothingFromPeople')}</p>
          )}
        </section>
      )}

      {announcements.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="updates">
          <h2 id="updates" className="flex items-center gap-2 text-xl font-bold text-text">
            <Megaphone aria-hidden className="size-6" />
            {t('community.announcements')}
          </h2>
          <ul className="flex flex-col gap-3">
            {announcements.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 rounded-lg bg-surface p-4 shadow-card">
                <p className="text-sm text-text-muted">
                  <Link
                    href={`/c/${a.community.slug}`}
                    className="font-semibold text-text hover:underline"
                  >
                    {t('home.announcement', { community: a.community.name })}
                  </Link>
                  {' · '}
                  {shortDateTime(a.createdAt)}
                </p>
                <p className="text-base whitespace-pre-line text-text">{a.body}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!newHere && (
        <p
          role="status"
          className="flex items-center gap-2 border-t border-border pt-6 text-text-muted"
        >
          <CheckCircle aria-hidden className="size-5 shrink-0 text-success" />
          {events.length ? t('home.caughtUpCount', { count: events.length }) : t('home.caughtUp')}
        </p>
      )}

      {!newHere && (
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/explore" tone="secondary">
            {t('home.explore')}
          </LinkButton>
          <LinkButton href="/c" tone="secondary">
            {t('home.findCommunities')}
          </LinkButton>
        </div>
      )}
    </div>
  );
}
