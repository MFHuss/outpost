const AVATAR_TONES = [
  'bg-peach-200 text-sand-900',
  'bg-sand-200 text-sand-900',
  'bg-moss-100 text-moss-600',
  'bg-sky-100 text-sky-600',
  'bg-peach-400 text-sand-900',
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

export function Avatar({ person, size = 'md' }: { person: Person; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'size-7 text-xs' : 'size-9 text-sm';
  if (person.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- uploads come from our own CDN
      <img
        src={person.avatarUrl}
        alt=""
        className={`${box} rounded-pill object-cover ring-2 ring-surface`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`${box} ${toneFor(person.name)} inline-flex items-center justify-center rounded-pill font-semibold ring-2 ring-surface`}
    >
      {initials(person.name)}
    </span>
  );
}

/** A person you know or met. The social layer's smallest unit. */
export function PersonChip({ person, detail }: { person: Person; detail?: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-pill bg-surface py-1 pr-3 pl-1 shadow-card">
      <Avatar person={person} size="sm" />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-sm font-semibold text-text">{person.name}</span>
        {detail && <span className="truncate text-xs text-text-muted">{detail}</span>}
      </span>
    </span>
  );
}

/** Overlapping faces, e.g. friends who are going. */
export function AvatarStack({ people, max = 3 }: { people: Person[]; max?: number }) {
  return (
    <span className="flex -space-x-2">
      {people.slice(0, max).map((p) => (
        <Avatar key={p.name} person={p} size="sm" />
      ))}
    </span>
  );
}
