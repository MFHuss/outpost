'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  CalendarBlank,
  Compass,
  House,
  PlusCircle,
  UserCircle,
  UsersThree,
  type Icon,
} from '@phosphor-icons/react';
import { t } from '@outpost/i18n';

const ITEMS: { href: string; label: string; icon: Icon; sidebarOnly?: boolean }[] = [
  { href: '/home', label: t('nav.home'), icon: House },
  { href: '/explore', label: t('nav.explore'), icon: Compass },
  // Phones reach communities from Explore and Home; the tab bar stays at five.
  { href: '/c', label: t('community.explore'), icon: UsersThree, sidebarOnly: true },
  { href: '/create', label: t('nav.create'), icon: PlusCircle },
  { href: '/plans', label: t('nav.plans'), icon: CalendarBlank },
  { href: '/you', label: t('nav.you'), icon: UserCircle },
];

function useActive() {
  const pathname = usePathname();
  return (href: string) => pathname === href || pathname.startsWith(`${href}/`);
}

/** Desktop: a column of links in the sidebar. */
export function SideNav() {
  const active = useActive();
  return (
    <ul className="flex flex-col gap-1">
      {ITEMS.map(({ href, label, icon: Icon }) => {
        const on = active(href);
        return (
          <li key={href}>
            <Link
              href={href}
              aria-current={on ? 'page' : undefined}
              className={`relative flex min-h-11 items-center gap-3 rounded-md px-3 text-base font-bold ${
                on
                  ? 'bg-accent-surface text-accent-pressed before:absolute before:inset-y-2 before:-left-3 before:w-1.5 before:rounded-r-sm before:bg-accent'
                  : 'text-text hover:bg-surface-muted'
              }`}
            >
              <Icon aria-hidden weight={on ? 'fill' : 'regular'} className="size-6" />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Phones: the five tabs along the bottom (screen-inventory.md, App structure). */
export function TabBar() {
  const active = useActive();
  return (
    <ul className="grid grid-cols-5">
      {ITEMS.filter((item) => !item.sidebarOnly).map(({ href, label, icon: Icon }) => {
        const on = active(href);
        return (
          <li key={href}>
            <Link
              href={href}
              aria-current={on ? 'page' : undefined}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-bold ${
                on
                  ? 'text-accent-pressed before:absolute before:inset-x-4 before:-top-0.5 before:h-1 before:rounded-b-sm before:bg-accent'
                  : 'text-text-muted'
              }`}
            >
              <Icon aria-hidden weight={on ? 'fill' : 'regular'} className="size-6" />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function BellLink({ unread }: { unread: number }) {
  const label =
    unread > 0
      ? `${t('nav.notifications')}, ${t('nav.unread', { count: unread })}`
      : t('nav.notifications');
  return (
    <Link
      href="/notifications"
      aria-label={label}
      className="relative inline-flex size-11 items-center justify-center rounded-pill text-text hover:bg-surface-muted"
    >
      <Bell aria-hidden weight={unread > 0 ? 'fill' : 'regular'} className="size-6" />
      {unread > 0 && (
        <span
          aria-hidden
          className="absolute top-1.5 right-1.5 min-w-4.5 rounded-pill bg-accent px-1 text-center text-[11px] leading-4.5 font-bold text-on-accent"
        >
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}
