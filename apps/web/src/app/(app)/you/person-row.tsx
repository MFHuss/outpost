import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Schemas } from '@outpost/api-client';
import { Avatar } from '@/components/person-chip';

/** One person in a list, linking to their profile (7.1), with room for an action. */
export function PersonRow({
  person,
  detail,
  children,
}: {
  person: Schemas['PersonDto'];
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <Link
        href={`/u/${person.username}`}
        className="flex min-h-11 min-w-0 items-center gap-3 rounded-md outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-info"
      >
        <Avatar person={{ name: person.displayName, avatarUrl: person.avatarUrl ?? undefined }} />
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate font-semibold text-text">{person.displayName}</span>
          <span className="truncate text-sm text-text-muted">
            {detail ?? `@${person.username}`}
          </span>
        </span>
      </Link>
      {children}
    </li>
  );
}

export function PeopleList({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col divide-y divide-border">{children}</ul>;
}
