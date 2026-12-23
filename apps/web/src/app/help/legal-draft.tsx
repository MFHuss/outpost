import Link from 'next/link';
import type { ReactNode } from 'react';
import { t } from '@outpost/i18n';
import { PageTitle, Paper } from '@/components/surfaces';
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
      <Paper
        as="section"
        tone="note"
        role="note"
        aria-labelledby="draft-label"
        className="flex flex-col gap-1 px-4 py-3"
      >
        <p id="draft-label" className="font-bold">
          {t('legal.draftLabel')}
        </p>
        <p>{t('legal.draftBody')}</p>
      </Paper>
      {children}
      <SupportContact email={env().SUPPORT_EMAIL} />
    </article>
  );
}
