import Link from 'next/link';
import { t } from '@outpost/i18n';
import { PageTitle, Paper } from '@/components/surfaces';
import type { PolicyText } from '@/content/policies';

/** The full text of one published version (ADR 0052). The wording is the owner's, shown as given. */
export function PolicyPage({ title, text }: { title: string; text: PolicyText }) {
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
        <p className="text-text">{t('policies.version', { version: text.version })}</p>
      </header>
      <Paper className="flex flex-col gap-6 p-5 wrap-anywhere">
        {text.sections.map((section, i) => (
          <section key={i} className="flex flex-col gap-2">
            <h2 className="text-xl font-bold text-text">{section.heading}</h2>
            {section.paragraphs.map((paragraph, j) => (
              <p key={j} className="break-words text-text">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
      </Paper>
    </article>
  );
}
