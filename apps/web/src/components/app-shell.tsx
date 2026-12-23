import type { ReactNode } from 'react';
import Link from 'next/link';
import { LegalLinks } from './legal-links';
import { t } from '@outpost/i18n';
import { serverApi } from '@/lib/api';
import { BellLink, SideNav, TabBar } from './nav';
import { SignInButton } from './sign-in-button';
import { Wordmark } from './wordmark';

/**
 * Signed in: sidebar on wide screens, bottom tabs on phones. Signed out (a
 * shared event link, or Explore): just the wordmark and a sign-in button.
 */
export async function AppShell({
  signedIn,
  signInNext,
  children,
}: {
  signedIn: boolean;
  signInNext?: string;
  children: ReactNode;
}) {
  let unread = 0;
  if (signedIn) {
    const api = await serverApi();
    unread = (await api.GET('/v1/notifications/unread-count')).data?.count ?? 0;
  }

  return (
    // minmax(0,1fr): the content column may be narrower than its widest strip of chips, so
    // the strips scroll inside themselves and the page doesn't (large text sizes).
    <div className={`min-h-dvh ${signedIn ? 'md:grid md:grid-cols-[15rem_minmax(0,1fr)]' : ''}`}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2"
      >
        {t('nav.skipToContent')}
      </a>

      {signedIn && (
        // The sidebar is a straight sheet of paper down the left of the board.
        <aside className="sticky top-0 hidden h-dvh p-3 md:block">
          <div className="flex h-full flex-col gap-8 rounded-hand bg-surface px-3 py-5 shadow-card">
            <div className="flex items-center justify-between pl-1">
              <Wordmark />
              <BellLink unread={unread} />
            </div>
            <nav aria-label={t('nav.main')}>
              <SideNav />
            </nav>
          </div>
        </aside>
      )}

      <div className="flex min-h-dvh min-w-0 flex-col">
        <header
          className={`sticky top-0 z-10 flex items-center justify-between border-b-2 border-dashed border-border-strong bg-canvas/95 px-4 py-2 backdrop-blur ${
            signedIn ? 'md:hidden' : ''
          }`}
        >
          <Wordmark />
          {signedIn ? (
            <BellLink unread={unread} />
          ) : (
            // Back to this page afterwards: a shared event link, say (with its invite token).
            <SignInButton next={signInNext} tone="secondary">
              {t('nav.signIn')}
            </SignInButton>
          )}
        </header>

        <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-8 md:px-8">
          {children}
        </main>

        <footer
          className={`mx-auto w-full max-w-3xl px-4 text-sm md:px-8 md:pb-12 ${signedIn ? 'pb-28' : 'pb-8'}`}
        >
          <div className="flex flex-col">
            <Link
              href="/help"
              className="inline-flex min-h-11 items-center self-start font-bold text-text-muted underline-offset-4 hover:underline"
            >
              {t('help.title')}
            </Link>
            <LegalLinks />
          </div>
        </footer>

        {signedIn && (
          <nav
            aria-label={t('nav.main')}
            className="fixed inset-x-0 bottom-0 z-10 border-t-2 border-border-strong bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
          >
            <TabBar />
          </nav>
        )}
      </div>
    </div>
  );
}
