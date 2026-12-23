import Link from 'next/link';
import { UsersThree } from '@phosphor-icons/react/dist/ssr';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import { AvatarStack } from '@/components/person-chip';
import { Fastener, pinning } from '@/components/pinning';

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
  const pin = pinning(`/c/${c.slug}`);
  return (
    // Pinned to the board like an event card: a card, so it may tilt (ADR 0028).
    <Link
      href={`/c/${c.slug}`}
      className={`relative flex w-full gap-4 rounded-hand bg-surface p-4 shadow-card transition-transform duration-200 ease-out focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-info motion-safe:hover:rotate-0 ${pin.tilt}`}
    >
      <Fastener tape={pin.tape} />
      <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-note">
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
          <UsersThree aria-hidden className="size-7 text-accent-pressed" />
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="font-heading text-lg leading-snug font-bold wrap-anywhere text-text">
          {c.name}
        </span>
        <span className="text-sm text-text-muted">
          {t('community.membersCount', { count: c.memberCount })}
          {c.neighbourhood && ` · ${c.neighbourhood}`}
        </span>
        {friends && (
          <span className="flex items-center gap-2 text-sm text-text">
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
    <ul className="grid grid-cols-1 gap-x-5 gap-y-7 pt-2 sm:grid-cols-2">
      {communities.map((c) => (
        <li key={c.id} className="flex min-w-0">
          <CommunityCard community={c} />
        </li>
      ))}
    </ul>
  );
}
