import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CheckCircle, Megaphone } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { formatInZone } from '@outpost/validation';
import { PageTitle, Paper, SectionHeading } from '@/components/board';
import { EventBoard, EventList } from '@/components/event-summary-card';
import { LinkButton } from '@/components/link-button';
import { PersonChip } from '@/components/person-chip';
import { Fastener, pinning } from '@/components/pinning';
import { currentMe, serverApi } from '@/lib/api';
import { shortDateTime } from '@/lib/format';

export const metadata = { title: t('nav.home') };

const YOURS_SHOWN = 3;

const today = () =>
  formatInZone(new Date(), 'America/Edmonton', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

/**
 * Screen 2.1, "your people": friends' plans and your communities' events,
 * soonest first, with no ranking. The feed ends (social-model.md).
 *
 * Corkboard (ADR 0028): your own plans pinned at the top, friends who are open to
 * plans as sticky notes, then the board from your people, one day at a time.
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
      <PageTitle kicker={today()}>{t('home.greeting', { name: me.profile.displayName })}</PageTitle>

      {newHere && (
        // A sticky note with buttons on it, so it stays straight (ADR 0028).
        <Paper tone="note" className="flex flex-col gap-4 p-5">
          <p className="text-base text-text">{t('home.newHere')}</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/c">{t('home.findCommunities')}</LinkButton>
            <LinkButton href="/explore" tone="secondary">
              {t('home.explore')}
            </LinkButton>
          </div>
        </Paper>
      )}

      {yours.length > 0 && (
        <section className="flex flex-col gap-4" aria-labelledby="yours">
          <SectionHeading
            id="yours"
            action={
              yours.length > YOURS_SHOWN && (
                <Link
                  href="/plans"
                  className="tap-link text-sm font-bold text-accent-pressed underline-offset-4 hover:underline"
                >
                  {t('home.seeYourPlans')}
                </Link>
              )
            }
          >
            {t('home.yourPlans')}
          </SectionHeading>
          <EventList events={yours.slice(0, YOURS_SHOWN)} />
        </section>
      )}

      {open.length > 0 && (
        <section className="flex flex-col gap-4" aria-labelledby="open">
          <SectionHeading id="open">{t('home.openToPlans')}</SectionHeading>
          <ul className="grid gap-x-5 gap-y-6 pt-2 sm:grid-cols-2">
            {open.map((o) => {
              // Each one is a sticky note pinned up by a friend: a card, so it may tilt.
              const pin = pinning(`open:${o.person.username}`);
              return (
                <li
                  key={o.person.username}
                  className={`relative flex flex-col gap-3 rounded-hand bg-note p-4 pt-5 shadow-card ${pin.tilt}`}
                >
                  <Fastener tape={false} />
                  <Link
                    href={`/u/${o.person.username}`}
                    className="self-start rounded-pill outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-info"
                  >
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
              );
            })}
          </ul>
        </section>
      )}

      {!newHere && (
        <section className="flex flex-col gap-4" aria-labelledby="people">
          <SectionHeading id="people">{t('home.fromYourPeople')}</SectionHeading>
          {events.length ? (
            <EventBoard events={events} />
          ) : (
            <p className="text-text-muted">{t('home.nothingFromPeople')}</p>
          )}
        </section>
      )}

      {announcements.length > 0 && (
        <section className="flex flex-col gap-4" aria-labelledby="updates">
          <SectionHeading id="updates" icon={<Megaphone aria-hidden className="size-6" />}>
            {t('community.announcements')}
          </SectionHeading>
          <ul className="flex flex-col gap-5 pt-1">
            {announcements.map((a) => (
              // A notice pinned up by the community: straight, held by a pin.
              <li key={a.id} className="relative">
                <Fastener tape={false} />
                <Paper className="flex flex-col gap-1 p-4 pt-5">
                  <p className="text-sm text-text-muted">
                    <Link
                      href={`/c/${a.community.slug}`}
                      className="font-bold text-text underline-offset-4 hover:underline"
                    >
                      {t('home.announcement', { community: a.community.name })}
                    </Link>
                    {' · '}
                    {shortDateTime(a.createdAt)}
                  </p>
                  <p className="text-base whitespace-pre-line text-text">{a.body}</p>
                </Paper>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!newHere && (
        <p
          role="status"
          className="flex items-center gap-2 border-t-2 border-dashed border-border-strong pt-6 text-text-muted"
        >
          <CheckCircle aria-hidden weight="fill" className="size-5 shrink-0 text-success" />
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
