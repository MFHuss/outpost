import Link from 'next/link';
import { t, type MessageKey } from '@outpost/i18n';
import { PageTitle, SectionHeading } from '@/components/board';

export const metadata = { title: t('help.guidelinesTitle') };

/*
 * DRAFT, NEEDS OWNER REVIEW BEFORE LAUNCH (docs/open-questions.md, 2026-09-30).
 * Screen 11.7, community guidelines. Written to match what moderation actually
 * does today (apps/api/src/moderation): report reasons, then warn, remove
 * content or suspend. The inbox "warning" notification links here.
 */
const RULES = ['hate', 'harassment', 'safety', 'fraud', 'spam', 'tags'] as const;
const CONSEQUENCES = ['warn', 'remove', 'suspend', 'serious'] as const;

export default function GuidelinesPage() {
  return (
    <article className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <Link
          href="/help"
          className="tap-link self-start text-sm font-semibold text-accent-pressed underline-offset-4 hover:underline"
        >
          {t('help.backToHelp')}
        </Link>
        <PageTitle>{t('help.guidelinesTitle')}</PageTitle>
        <p className="text-lg text-text">{t('help.guidelines.intro')}</p>
      </header>

      <section className="flex flex-col gap-5 rounded-hand bg-surface p-5 shadow-card">
        {RULES.map((rule) => (
          <div key={rule} className="flex flex-col gap-1">
            <SectionHeading>{t(`help.guidelines.${rule}Title` as MessageKey)}</SectionHeading>
            <p className="text-text">{t(`help.guidelines.${rule}` as MessageKey)}</p>
          </div>
        ))}
      </section>

      <section
        aria-labelledby="consequences-title"
        className="flex flex-col gap-3 rounded-hand bg-surface p-5 shadow-card"
      >
        <SectionHeading id="consequences-title">
          {t('help.guidelines.consequencesTitle')}
        </SectionHeading>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-text marker:text-text-muted">
          {CONSEQUENCES.map((c) => (
            <li key={c}>{t(`help.guidelines.${c}` as MessageKey)}</li>
          ))}
        </ul>
      </section>

      <p className="text-text">{t('help.guidelines.reportCta')}</p>
      <p className="font-semibold text-danger">{t('help.emergency')}</p>
    </article>
  );
}
