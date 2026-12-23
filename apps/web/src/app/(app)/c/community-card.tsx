import Link from 'next/link';
import { UsersThree } from '@phosphor-icons/react/dist/ssr';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { paperStyles } from '@/components/surfaces';
import { AvatarStack } from '@/components/person-chip';

type Summary = Schemas['CommunitySummaryDto'];

/** One line about friends who are members, only when there are any (never a made-up number). */
export function friendsLine(friends: Schemas['PersonDto'][]): string | null {
  if (!friends.length) return null;
  const name = friends[0]!.displayName;
  return friends.length === 1
    ? t('community.friendsHere', { name, count: 1 })
    : t('community.friendsHereMore', { name, count: friends.length - 1 });
}

function roleBadge(role: Summary['viewer']['role']): string | null {
  if (role === 'owner' || role === 'host') return t('community.youHost');
  if (role === 'member') return t('community.following');
  if (role === 'pending') return t('community.requested');
  return null;
}

/** Explore, the communities list and "related communities" (screens 3.1, 3.6). */
export function CommunityCard({ community: c }: { community: Summary }) {
  const friends = friendsLine(c.friendsInIt);
  const badge = roleBadge(c.viewer.role);
  return (
    <Link
      href={`/c/${c.slug}`}
      className={paperStyles(
        'paper',
        'flex w-full gap-4 p-4 hover:border-border-strong focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info',
      )}
    >
      <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-signal-surface text-on-signal-surface">
        {c.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- our CDN, already resized
          <img
            loading="lazy"
            decoding="async"
            src={c.coverUrl}
            alt=""
            className="size-full object-cover"
          />
        ) : (
          <UsersThree aria-hidden className="size-7" />
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-1 wrap-anywhere">
        <span className="text-lg leading-snug font-bold text-text">{c.name}</span>
        <span className="text-sm text-text-muted">
          {t('community.membersCount', { count: c.memberCount })}
          {c.neighbourhood && ` · ${c.neighbourhood}`}
        </span>
        {friends && (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text">
            <AvatarStack
              people={c.friendsInIt.map((p) => ({
                name: p.displayName,
                avatarUrl: p.avatarUrl ?? undefined,
              }))}
            />
            {friends}
          </span>
        )}
        {badge && <span className="text-sm font-bold text-accent-pressed">{badge}</span>}
        {!friends && !badge && c.tags.length > 0 && (
          <span className="truncate text-sm text-text-muted">
            {c.tags
              .slice(0, 3)
              .map((tag) => tag.label)
              .join(' · ')}
          </span>
        )}
      </span>
    </Link>
  );
}

export function CommunityList({ communities }: { communities: Summary[] }) {
  return (
    // As many across as fit: one on a phone, two in a column of text, four on a wide page.
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5">
      {communities.map((c) => (
        <li key={c.id} className="flex min-w-0">
          <CommunityCard community={c} />
        </li>
      ))}
    </ul>
  );
}
