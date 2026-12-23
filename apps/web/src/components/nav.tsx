'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  Bell,
  CalendarBlank,
  Compass,
  House,
  MagnifyingGlass,
  Plus,
  User,
  UsersThree,
  type Icon,
} from '@phosphor-icons/react';
import { t } from '@outpost/i18n';
import { Wordmark } from './wordmark';

/** The person whose header it is. Null while they are still setting up their account. */
export interface HeaderPerson {
  name: string;
  avatarUrl?: string | null;
}

const TABS: { href: string; label: string; icon: Icon; also?: string[] }[] = [
  { href: '/home', label: t('nav.home'), icon: House },
  { href: '/explore', label: t('nav.explore'), icon: Compass },
  { href: '/plans', label: t('nav.plans'), icon: CalendarBlank },
  // Friends, crews and communities are one place in the header (ADR 0062).
  { href: '/you/people', label: t('shell.people'), icon: UsersThree, also: ['/you/crews', '/c'] },
];

const within = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/** Which tab a page belongs to, if any: an event or your own profile belongs to none. */
export function currentTab(pathname: string): string | undefined {
  return TABS.find(({ href, also = [] }) => [href, ...also].some((h) => within(pathname, h)))?.href;
}

/*
 * The layout follows the header's own width in rem (a container query), not the window's: at
 * twice the text size the same window holds half as much, and media queries don't notice that.
 * The steps sit 2rem under 768, 1024 and 1152 px so that a scrollbar doesn't move them:
 *   46rem  one row, tabs with words
 *   62rem  the search field
 *   70rem  "Make a plan" in words
 * Under 16rem (a 320 px phone at twice the text size) the sides and gaps shrink so that the three
 * round buttons still fit.
 */
const ROW =
  'mx-auto flex w-full max-w-[90rem] items-center px-2 @min-[16rem]:px-4 @min-[62rem]:px-8';

/**
 * Sticks to the top on every page. On a phone it is two rows; when the window is short as well (a
 * phone on its side, or zoomed far in) only the tabs stay, unless focus is in the first row. How
 * much room it takes is in globals.css too, as the page's scroll padding.
 */
export function HeaderBar({ children }: { children: ReactNode }) {
  return (
    <header
      data-shell-header
      className="@container sticky top-0 z-20 border-b border-border bg-surface-raised max-md:[@media(max-height:30rem)]:-top-13 has-[[data-first-row]_:focus-visible]:top-0!"
    >
      {children}
    </header>
  );
}

export function SignedInHeader({
  unread,
  person,
}: {
  unread: number;
  person: HeaderPerson | null;
}) {
  return (
    <HeaderBar>
      <div
        data-first-row
        className={`${ROW} min-h-13 flex-wrap gap-2 @min-[46rem]:min-h-17 @min-[46rem]:flex-nowrap`}
      >
        <HomeLink href="/home" />
        <HeaderSearch />
        <nav
          aria-label={t('nav.main')}
          className="hidden self-stretch @min-[46rem]:block @min-[62rem]:ms-2"
        >
          <Tabs />
        </nav>
        <div className="ms-auto flex items-center gap-1 @min-[16rem]:gap-2">
          <BellLink unread={unread} />
          <MakePlanLink />
          <ProfileLink person={person} />
        </div>
      </div>
      <nav aria-label={t('nav.main')} className="@min-[46rem]:hidden">
        <Tabs iconsOnly />
      </nav>
    </HeaderBar>
  );
}

/** The wordmark and one thing to do: a shared event link, Explore or Help, signed out. */
export function SignedOutHeader({ children }: { children: ReactNode }) {
  return (
    <HeaderBar>
      <div
        data-first-row
        className={`${ROW} min-h-13 flex-wrap justify-between gap-2 py-1 @min-[46rem]:min-h-17`}
      >
        <HomeLink href="/" />
        {children}
      </div>
    </HeaderBar>
  );
}

function HomeLink({ href }: { href: string }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center rounded-md">
      <Wordmark />
    </Link>
  );
}

/** Four tabs: icons across the width on a phone, icons and words beside the wordmark on a wide screen. */
function Tabs({ iconsOnly = false }: { iconsOnly?: boolean }) {
  const current = currentTab(usePathname());
  return (
    <ul className={iconsOnly ? 'grid grid-cols-4' : 'flex h-full'}>
      {TABS.map(({ href, label, icon: Icon }) => {
        const on = href === current;
        return (
          <li key={href}>
            <Link
              href={href}
              aria-current={on ? 'page' : undefined}
              aria-label={iconsOnly ? label : undefined}
              title={iconsOnly ? label : undefined}
              // The ring goes inside: the tabs touch each other and the page below.
              className={`relative flex h-full items-center justify-center text-base font-bold focus-visible:-outline-offset-3 ${
                iconsOnly ? 'min-h-12' : 'gap-2 px-2 @min-[80rem]:px-5'
              } ${
                on
                  ? // A border, not a background, so forced colours keep it.
                    'text-signal after:absolute after:inset-x-0 after:bottom-0 after:border-b-3 after:border-signal-line'
                  : 'text-text-muted hover:bg-surface-muted hover:text-text'
              }`}
            >
              <Icon
                aria-hidden
                weight={on ? 'fill' : 'regular'}
                className={iconsOnly ? 'size-6.5' : 'size-6'}
              />
              {!iconsOnly && label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Goes to Explore, which has the filters. Its name differs from the field there. A plain form, so
 * the page loads afresh: Explore's own field would keep the last search through a soft navigation.
 */
function HeaderSearch() {
  const onExplore = usePathname() === '/explore';
  const q = useSearchParams().get('q') ?? '';
  const shown = onExplore ? q : '';
  return (
    <form
      action="/explore"
      role="search"
      className="relative ms-2 hidden w-70 min-w-0 shrink @min-[62rem]:block"
    >
      <MagnifyingGlass
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-3.5 my-auto size-5 text-text-muted"
      />
      <input
        // Follows the address: a search made on Explore, or cleared there, shows here as well.
        key={shown}
        name="q"
        type="search"
        enterKeyHint="search"
        defaultValue={shown}
        maxLength={100}
        aria-label={t('shell.searchPlaceholder')}
        placeholder={t('shell.searchPlaceholder')}
        // The border is there for forced colours, which drop the background.
        className="min-h-11 w-full rounded-pill border border-transparent bg-surface-muted ps-10.5 pe-3 text-base text-text placeholder:text-text-muted"
      />
    </form>
  );
}

const ROUND = 'relative inline-flex size-11 shrink-0 items-center justify-center rounded-pill';

function BellLink({ unread }: { unread: number }) {
  const on = within(usePathname(), '/notifications');
  const shown = unread > 99 ? '99+' : String(unread);
  const exact = t('nav.unread', { count: unread });
  // The name has what is shown in it, for someone who says "click 99+", and then the real number.
  const label =
    unread > 0
      ? `${t('nav.notifications')}, ${unread > 99 ? `${shown}, ${exact}` : exact}`
      : t('nav.notifications');
  return (
    <Link
      href="/notifications"
      aria-label={label}
      aria-current={on ? 'page' : undefined}
      title={t('nav.notifications')}
      className={`${ROUND} bg-surface-muted text-text hover:text-signal ${on ? CURRENT_RING : ''}`}
    >
      <Bell aria-hidden weight={unread > 0 || on ? 'fill' : 'regular'} className="size-6" />
      {unread > 0 && (
        <span
          aria-hidden
          className="absolute -end-1 -top-0.5 min-w-5 rounded-pill border border-surface-raised bg-signal px-1 text-center text-xs leading-4.5 font-bold text-surface-raised"
        >
          {shown}
        </span>
      )}
    </Link>
  );
}

/** A plus in a circle, and the words once there is room for them. */
function MakePlanLink() {
  const on = within(usePathname(), '/create');
  return (
    <Link
      href="/create"
      aria-current={on ? 'page' : undefined}
      title={t('shell.makePlan')}
      className={`${ROUND} gap-2 bg-accent text-base font-bold text-on-accent hover:bg-accent-pressed @min-[70rem]:w-auto @min-[70rem]:px-5 ${
        on ? CURRENT_RING : ''
      }`}
    >
      <Plus aria-hidden weight="bold" className="size-5" />
      <span className="sr-only @min-[70rem]:not-sr-only">{t('shell.makePlan')}</span>
    </Link>
  );
}

/** Your own face. It carries the ring on your profile and settings, which no tab covers. */
function ProfileLink({ person }: { person: HeaderPerson | null }) {
  const pathname = usePathname();
  const on = within(pathname, '/you') && !currentTab(pathname);
  const letters = person?.avatarUrl ? '' : initials(person?.name);
  return (
    <Link
      href="/you"
      // The name holds the letters on screen, so "click J M" finds it by voice (WCAG 2.5.3).
      aria-label={[t('shell.yourProfile'), letters].filter(Boolean).join(', ')}
      aria-current={on ? 'page' : undefined}
      title={t('shell.yourProfile')}
      className={`${ROUND} bg-signal-surface text-base font-bold text-on-signal-surface ${
        on ? CURRENT_RING : ''
      }`}
    >
      {person?.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- uploads come from our own CDN
        <img src={person.avatarUrl} alt="" className="size-full rounded-pill object-cover" />
      ) : (
        letters || <User aria-hidden weight="bold" className="size-5" />
      )}
    </Link>
  );
}

/** Where you are, for the round buttons: the same orange as the line under a tab. */
const CURRENT_RING = 'ring-2 ring-signal-line ring-offset-2 ring-offset-surface-raised';

const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0]!.toUpperCase())
    .join('');
