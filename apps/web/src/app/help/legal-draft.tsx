import Link from 'next/link';
import type { ReactNode } from 'react';
import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/board';
import { SupportContact } from '@/components/support-contact';
import { env } from '@/lib/env';

/**
 * A legal page whose text is not written yet (SOC-APP-19). It says plainly that
 * it is a draft and contains no terms of its own: the wording is for a lawyer.
 */
export function LegalDraft({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link
          href="/help"
          className="tap-link self-start text-sm font-semibold text-accent-pressed underline-offset-4 hover:underline"
        >
          {t('help.backToHelp')}
        </Link>
        <PageTitle>{title}</PageTitle>
      </header>
      <section
        role="note"
        aria-labelledby="draft-label"
        className="flex flex-col gap-2 rounded-hand bg-note px-4 py-3 shadow-card"
      >
        <p id="draft-label" className="text-sm font-bold tracking-wide text-text uppercase">
          {t('legal.draftLabel')}
        </p>
        <p className="text-text">{t('legal.draftBody')}</p>
      </section>
      {children}
      <SupportContact email={env().SUPPORT_EMAIL} />
    </article>
  );
}
