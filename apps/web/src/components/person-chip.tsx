import Link from 'next/link';
import type { ReactNode } from 'react';
import { AvatarPhoto } from './avatar-photo';

// Role pairs from the contrast test, so initials stay readable in light and dark.
const AVATAR_TONES = [
  'bg-signal-surface text-text',
  'bg-surface-muted text-text',
  'bg-accent-surface text-accent-pressed',
  'bg-success-surface text-success',
];

function toneFor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length]!;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => [...part][0]!.toUpperCase())
    .join('');
}

export interface Person {
  name: string;
  avatarUrl?: string;
}

export function Avatar({
  person,
  size = 'md',
  square = false,
}: {
  person: Person;
  size?: 'sm' | 'md';
  /** A community, not a person. */
  square?: boolean;
}) {
  const box = `${size === 'sm' ? 'size-7 text-xs' : 'size-9 text-sm'} ${square ? 'rounded-sm' : 'rounded-pill'} shrink-0`;
  const letters = (
    <span
      aria-hidden
      className={`${box} ${toneFor(person.name)} inline-flex items-center justify-center font-bold ring-2 ring-surface forced-colors:border`}
    >
      {initials(person.name)}
    </span>
  );
  if (!person.avatarUrl) return letters;
  return (
    <AvatarPhoto
      src={person.avatarUrl}
      className={`${box} object-cover ring-2 ring-surface`}
      initials={letters}
    />
  );
}

/** To someone's profile. Someone who deleted their account has no username and no page. */
export function ProfileLink({
  username,
  className,
  children,
}: {
  username: string;
  className?: string;
  children: ReactNode;
}) {
  if (!username) return <span className={className}>{children}</span>;
  return (
    <Link href={`/u/${username}`} className={className}>
      {children}
    </Link>
  );
}

/** A person you know or met. The social layer's smallest unit, and often a link. */
export function PersonChip({ person, detail }: { person: Person; detail?: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-pill border border-border bg-surface py-1 ps-1 pe-3">
      <Avatar person={person} size="sm" />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-bold text-text">{person.name}</span>
        {detail && <span className="truncate text-xs text-text-muted">{detail}</span>}
      </span>
    </span>
  );
}

/** Overlapping faces, e.g. friends who are going. */
export function AvatarStack({ people, max = 3 }: { people: Person[]; max?: number }) {
  return (
    <span className="flex shrink-0 -space-x-1">
      {people.slice(0, max).map((p, i) => (
        // Two friends can have the same name.
        <Avatar key={`${i}:${p.name}`} person={p} size="sm" />
      ))}
    </span>
  );
}
