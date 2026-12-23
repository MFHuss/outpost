'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { PolicyStatus } from '@outpost/validation';
import { t } from '@outpost/i18n';
import { staysOpen } from '@/lib/policy-ask';
import { PageTitle, Paper } from './surfaces';
import { Button } from './button';
import { PolicyAnswer } from './policy-answer';

/** The layout isn't drawn again while someone moves around the app, so ask again this often. */
const CHECK_EVERY_MS = 5 * 60_000;

/**
 * Shows a policy that waits for an answer in place of the page someone opened (ADR 0052). The
 * address stays the same, so answering leaves them where they were going, invite link included.
 * A page that is already open is never replaced (someone may be filling in a form): a version
 * published meanwhile is asked about at the next page.
 */
export function PolicyGate({ asks, children }: { asks: PolicyStatus[]; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const asking = asks.length > 0;

  const [page, setPage] = useState({ pathname, open: !asking });
  if (page.pathname !== pathname) setPage({ pathname, open: !asking });
  else if (!asking && !page.open) setPage({ pathname, open: true });
  const show = asking && !page.open && !staysOpen(pathname);

  const checkedAt = useRef(0);
  useEffect(() => {
    checkedAt.current = Date.now();
  }, [asks]);
  useEffect(() => {
    if (Date.now() - checkedAt.current > CHECK_EVERY_MS) {
      checkedAt.current = Date.now();
      router.refresh();
    }
  }, [pathname, router]);

  // Answered on another device: coming back to this tab finds out.
  useEffect(() => {
    if (!show) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [show, router]);

  // The question and the page swap places without a page load, so focus (and with it a screen
  // reader) goes to the heading of whichever came.
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (show || shown.current) focusHeading(root.current);
    shown.current = show;
  }, [show]);

  return (
    <div ref={root} tabIndex={-1} className="outline-none">
      {show ? <PolicyQuestion asks={asks} /> : children}
    </div>
  );
}

function focusHeading(root: HTMLElement | null) {
  const heading = root?.querySelector('h1');
  heading?.setAttribute('tabindex', '-1');
  (heading ?? root)?.focus();
}

function PolicyQuestion({ asks }: { asks: PolicyStatus[] }) {
  const updated = asks.some((p) => p.acceptedVersion);
  return (
    <section className="flex flex-col gap-6">
      <PageTitle>{t(updated ? 'policies.updatedTitle' : 'policies.firstTitle')}</PageTitle>
      <p className="text-lg text-text">
        {t(updated ? 'policies.updatedBody' : 'policies.firstBody')}
      </p>
      <Paper>
        <PolicyAnswer asks={asks} notNow />
      </Paper>
      <Paper tone="slip" className="flex flex-col items-start gap-3 p-5">
        <p className="text-text">{t('policies.withoutAgreeing')}</p>
        <Link
          href="/you/settings"
          className="inline-flex min-h-11 items-center font-semibold text-accent-pressed underline underline-offset-4"
        >
          {t('policies.settingsLink')}
        </Link>
        <form action="/auth/sign-out" method="post">
          <Button type="submit" tone="secondary">
            {t('home.signOut')}
          </Button>
        </form>
      </Paper>
    </section>
  );
}
