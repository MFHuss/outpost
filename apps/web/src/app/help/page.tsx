import Link from 'next/link';
import { t, type MessageKey } from '@outpost/i18n';
import { TagRequestForm } from '@/components/tag-request-form';
import { LinkButton } from '@/components/link-button';
import { hasSession } from '@/lib/api';
import { PageTitle, Paper, SectionHeading } from '@/components/surfaces';
import { SupportContact } from '@/components/support-contact';
import { env } from '@/lib/env';

export const metadata = { title: t('help.title') };

const SAFETY = ['public', 'tell', 'travel', 'details', 'money', 'leave'] as const;
const GO_NO_GO = ['spots', 'free', 'paid'] as const;
const REPORTING = ['how', 'private', 'block', 'outcome'] as const;

/**
 * Screen 9.9. The go/no-go text follows vision.md and the free-event rule in
 * open-questions.md (2026-09-30): payments aren't live, so nothing here
 * promises charging behaviour beyond what the docs settle.
 */
export default async function HelpPage() {
  const signedIn = await hasSession();
  const supportEmail = env().SUPPORT_EMAIL;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <PageTitle>{t('help.title')}</PageTitle>
        <p className="text-lg text-text">{t('help.intro')}</p>
        <p
          role="note"
          className="rounded-lg bg-danger-surface px-4 py-3 font-bold text-danger forced-colors:border"
        >
          {t('help.emergency')}
        </p>
      </header>

      <Section id="safety" title={t('help.safetyTitle')}>
        <List keys={SAFETY.map((k) => `help.safety.${k}` as MessageKey)} />
      </Section>

      <Section id="go-no-go" title={t('help.goNoGoTitle')}>
        <List keys={GO_NO_GO.map((k) => `help.goNoGo.${k}` as MessageKey)} />
      </Section>

      <Section id="report" title={t('help.reportTitle')}>
        <List keys={REPORTING.map((k) => `help.report.${k}` as MessageKey)} />
        <Link
          href="/help/guidelines"
          className="tap-link self-start font-semibold text-accent-pressed underline underline-offset-4"
        >
          {t('help.guidelinesLink')}
        </Link>
      </Section>

      <Section id="tags" title={t('tagRequest.title')}>
        <p className="text-text">{t('tagRequest.body')}</p>
        {signedIn ? (
          <TagRequestForm />
        ) : (
          <LinkButton
            href="/auth/sign-in?next=%2Fhelp"
            tone="secondary"
            prefetch={false}
            className="self-start"
          >
            {t('tagRequest.signIn')}
          </LinkButton>
        )}
      </Section>

      <Section id="delete-account" title={t('account.deleteTitle')}>
        <p className="text-text">{t('account.deleteHelp')}</p>
        <Link
          href="/help/delete-account"
          className="tap-link self-start font-semibold text-accent-pressed underline underline-offset-4"
        >
          {t('help.deleteLink')}
        </Link>
      </Section>

      <Section id="contact" title={t('help.contactTitle')}>
        <p className="text-text">{t('help.contact')}</p>
        {supportEmail ? (
          <>
            <SupportContact email={supportEmail} />
            <p className="text-text">{t('help.contactPhoto')}</p>
          </>
        ) : (
          <p className="text-text">{t('help.contactNone')}</p>
        )}
      </Section>
    </div>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Paper
      as="section"
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 p-5 wrap-anywhere"
    >
      <SectionHeading id={`${id}-title`}>{title}</SectionHeading>
      {children}
    </Paper>
  );
}

function List({ keys }: { keys: MessageKey[] }) {
  return (
    <ul className="flex list-disc flex-col gap-2 pl-5 text-text marker:text-text-muted">
      {keys.map((k) => (
        <li key={k}>{t(k)}</li>
      ))}
    </ul>
  );
}
