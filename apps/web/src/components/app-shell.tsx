import type { ReactNode } from 'react';
import Link from 'next/link';
import { LegalLinks } from './legal-links';
import { t } from '@outpost/i18n';
import { currentMe, serverApi } from '@/lib/api';
import { SignedInHeader, SignedOutHeader, type HeaderPerson } from './nav';
import { SignInButton } from './sign-in-button';

const FOOTER_LINK =
  'inline-flex min-h-11 items-center font-bold text-text-muted underline-offset-4 hover:underline';

/**
 * Every page inside the app: a header that stays at the top (ADR 0062), the page, the footer.
 * Signed out (a shared event link, Explore, Help) the header is the wordmark and "Sign in".
 *
 * A page gets a column of reading width. One that needs the whole window (Home's week, an event
 * page) puts `data-page="wide"` on its root element.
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
  const { unread, person } = signedIn ? await headerData() : { unread: 0, person: null };

  return (
    <div className="group/shell flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-[max(0.5rem,env(safe-area-inset-left))] focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2"
      >
        {t('nav.skipToContent')}
      </a>

      {signedIn ? (
        <SignedInHeader unread={unread} person={person} />
      ) : (
        <SignedOutHeader>
          {/* Back to this page afterwards: a shared event link, say (with its invite token). */}
          <SignInButton next={signInNext} tone="secondary">
            {t('nav.signIn')}
          </SignInButton>
        </SignedOutHeader>
      )}

      <main
        id="main"
        className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-8 has-[[data-page=wide]]:max-w-[90rem] md:px-8"
      >
        {children}
      </main>

      <footer className="mx-auto w-full max-w-3xl px-4 pb-8 text-sm group-has-[[data-page=wide]]/shell:max-w-[90rem] md:px-8 md:pb-12">
        <div className="flex flex-col">
          <div className="flex flex-wrap gap-x-4">
            <Link href="/help" className={FOOTER_LINK}>
              {t('help.title')}
            </Link>
            {/* No tab of its own, so every page has a way there. */}
            <Link href="/c" className={FOOTER_LINK}>
              {t('community.explore')}
            </Link>
          </div>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}

/** Neither answer is worth losing the page over: without them the header is plainer. */
async function headerData(): Promise<{ unread: number; person: HeaderPerson | null }> {
  const api = await serverApi();
  const [count, me] = await Promise.all([api.GET('/v1/notifications/unread-count'), currentMe()]);
  const profile = me?.profile;
  return {
    unread: count.data?.count ?? 0,
    person: profile ? { name: profile.displayName, avatarUrl: profile.avatarUrl } : null,
  };
}
