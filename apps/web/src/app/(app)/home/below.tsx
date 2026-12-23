import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { formatInZone, todayIn, weekDays } from '@outpost/validation';
import { Paper, SectionHeading } from '@/components/surfaces';
import { EventSummaryCard } from '@/components/event-summary-card';
import { Avatar } from '@/components/person-chip';
import { shortDateTime } from '@/lib/format';
import { FollowButton } from './follow';
import { TIME, type Plan } from './plan';
import { ShowMore } from './show-more';

// What comes after the seven days. Each part is left out when there is nothing in it.

const LATER_MAX = 10;
const ANNOUNCEMENTS_MAX = 3;
const CALGARY = 'America/Edmonton';

const NAME_LINK =
  'font-bold text-text underline-offset-4 outline-none hover:underline focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info';

/** The link covers its row, so the whole row is one tap target. */
const COVERS = "after:absolute after:inset-0 after:content-['']";

/** Plans beyond the seven days, the person's own first. */
export function Later({ events, now }: { events: Plan[]; now: Date }) {
  if (!events.length) return null;
  const list = (part: Plan[]) => (
    <ul className="grid grid-cols-1 gap-x-8 gap-y-6 @min-[74rem]:grid-cols-3">
      {part.map((e) => (
        <li key={e.id} className="flex min-w-0">
          <EventSummaryCard event={e} variant="row" now={now} />
        </li>
      ))}
    </ul>
  );
  const rest = events.slice(LATER_MAX);
  return (
    <section className="flex flex-col gap-5" aria-labelledby="later">
      <SectionHeading
        id="later"
        action={
          <Link
            href="/plans"
            className="tap-link text-sm font-bold text-accent-pressed underline-offset-4 hover:underline"
          >
            {t('home.seeYourPlans')}
          </Link>
        }
      >
        {t('week.later')}
      </SectionHeading>
      {list(events.slice(0, LATER_MAX))}
      {rest.length > 0 && (
        <ShowMore count={rest.length}>
          <div className="pt-5">{list(rest)}</div>
        </ShowMore>
      )}
    </section>
  );
}

/** Friends who said they are open to plans. A note has an end, not a day, so it is not in the week. */
export function OpenToPlans({ open, now }: { open: Schemas['HomeOpenToPlansDto'][]; now: Date }) {
  if (!open.length) return null;
  const until = (at: string) =>
    weekDays(now).includes(todayIn(CALGARY, new Date(at)))
      ? t('planCard.dateTime', {
          date: formatInZone(at, CALGARY, { weekday: 'short' }),
          time: formatInZone(at, CALGARY, TIME),
        })
      : shortDateTime(at);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="open">
      <SectionHeading id="open">{t('home.openToPlans')}</SectionHeading>
      <ul className="grid grid-cols-1 gap-x-8 gap-y-5 @min-[74rem]:grid-cols-3">
        {open.map(({ person, text, until: at }) => (
          <Row
            key={person.username}
            avatar={
              <Avatar
                person={{ name: person.displayName, avatarUrl: person.avatarUrl ?? undefined }}
              />
            }
          >
            <Link href={`/u/${person.username}`} dir="auto" className={`${NAME_LINK} ${COVERS}`}>
              {person.displayName}
            </Link>
            <q dir="auto" className="text-base text-text">
              {text}
            </q>
            <span className="text-sm text-text-muted">
              {t('home.openUntil', { when: until(at) })}
            </span>
          </Row>
        ))}
      </ul>
    </section>
  );
}

/** The latest from communities the person follows. */
export function Announcements({
  announcements,
}: {
  announcements: Schemas['HomeAnnouncementDto'][];
}) {
  if (!announcements.length) return null;
  return (
    <section className="flex flex-col gap-4" aria-labelledby="updates">
      <SectionHeading id="updates">{t('community.announcements')}</SectionHeading>
      <ul className="grid grid-cols-1 items-start gap-4 @min-[74rem]:grid-cols-3">
        {announcements.slice(0, ANNOUNCEMENTS_MAX).map((a) => (
          <li key={a.id} className="min-w-0">
            <Paper className="flex flex-col items-start gap-1 p-4 wrap-anywhere">
              <Link
                href={`/c/${a.community.slug}`}
                className={`-my-2.5 inline-block py-2.5 ${NAME_LINK}`}
              >
                {t('home.announcement', { community: a.community.name })}
              </Link>
              <p className="text-sm text-text-muted">{shortDateTime(a.createdAt)}</p>
              <p dir="auto" className="text-base whitespace-pre-line text-text">
                {a.body}
              </p>
            </Paper>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A few communities to follow, for someone with no people here yet. */
export function Communities({
  communities,
  title,
}: {
  communities: Schemas['CommunitySummaryDto'][];
  title: string;
}) {
  if (!communities.length) return null;
  return (
    <section className="flex flex-col gap-5" aria-labelledby="communities">
      <div className="flex flex-col gap-1">
        <SectionHeading id="communities">{title}</SectionHeading>
        <p className="text-sm text-text-muted">{t('week.communitiesBody')}</p>
      </div>
      <ul className="flex max-w-3xl flex-col divide-y divide-border">
        {communities.map((c) => (
          <Row
            key={c.id}
            className="py-4 first:pt-0"
            avatar={<Avatar person={{ name: c.name, avatarUrl: c.coverUrl ?? undefined }} square />}
            // Asking to join, or following privately, is on the community's page.
            action={c.joinPolicy === 'open' && <FollowButton slug={c.slug} name={c.name} />}
          >
            <Link href={`/c/${c.slug}`} dir="auto" className={`${NAME_LINK} ${COVERS}`}>
              {c.name}
            </Link>
            <span className="text-sm text-text-muted">
              {t('community.membersCount', { count: c.memberCount })}
              {c.neighbourhood && ` · ${c.neighbourhood}`}
            </span>
          </Row>
        ))}
      </ul>
    </section>
  );
}

function Row({
  avatar,
  action,
  className = '',
  children,
}: {
  avatar: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li className={`relative flex min-h-11 min-w-0 items-start gap-3 ${className}`}>
      {avatar}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5 wrap-anywhere">
        {children}
      </div>
      {action}
    </li>
  );
}
