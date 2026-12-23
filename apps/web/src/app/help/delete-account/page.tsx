import Link from 'next/link';
import { t, type MessageKey } from '@outpost/i18n';
import { PageTitle, SectionHeading } from '@/components/board';
import { LinkButton } from '@/components/link-button';
import { SupportContact } from '@/components/support-contact';
import { hasSession } from '@/lib/api';
import { env } from '@/lib/env';

export const metadata = { title: t('deletePage.title') };

/*
 * The public address Google Play asks for (docs/operations/store-listing.md): how to delete an
 * account without the app, what goes and what stays. Keep it true to ACCOUNT_DELETION_COVERAGE in
 * apps/api/src/identity/account.ts and to the retention schedule in
 * docs/compliance/policies/data-classification-and-retention.md. The `account.*` lines are the
 * app's delete screen's own, so the two cannot drift apart.
 */
const ON_WEB = ['web1', 'web2', 'web3'] as const;
const GOES = ['goes', 'deletePhotos'] as const;
const EVENTS = ['hosting', 'going', 'communities'] as const;
const STAYS = ['staysHistory', 'staysAdded', 'staysPayments', 'staysSafety'] as const;
const HOW_LONG = ['signIn', 'photos', 'logs', 'backups', 'rest'] as const;

export default async function DeleteAccountHelpPage() {
  const signedIn = await hasSession();
  const email = env().SUPPORT_EMAIL;

  return (
    <article className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <Link
          href="/help"
          className="tap-link self-start text-sm font-semibold text-accent-pressed underline-offset-4 hover:underline"
        >
          {t('help.backToHelp')}
        </Link>
        <PageTitle>{t('deletePage.title')}</PageTitle>
        <p className="text-lg text-text">{t('deletePage.intro')}</p>
      </header>

      <Section id="how" title={t('deletePage.howTitle')}>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-text marker:text-text-muted">
          {ON_WEB.map((k) => (
            <li key={k}>{t(`deletePage.${k}`)}</li>
          ))}
        </ol>
        <LinkButton
          href={
            signedIn
              ? '/you/settings#delete-account'
              : '/auth/sign-in?next=%2Fyou%2Fsettings%23delete-account'
          }
          prefetch={false}
          className="self-start"
        >
          {t(signedIn ? 'deletePage.open' : 'deletePage.signIn')}
        </LinkButton>
        <p className="text-text">{t('deletePage.app')}</p>
        <p className="text-text">{t('deletePage.unfinished')}</p>
        <p className="text-text">{t('deletePage.suspended')}</p>
        {email && (
          <>
            <p className="text-text">{t('deletePage.byEmail')}</p>
            <SupportContact email={email} />
          </>
        )}
      </Section>

      <Section id="goes" title={t('account.goesTitle')}>
        <List keys={GOES.map((k) => `account.${k}` as MessageKey)} />
      </Section>
      <Section id="events" title={t('account.eventsTitle')}>
        <List keys={EVENTS.map((k) => `account.${k}` as MessageKey)} />
      </Section>
      <Section id="stays" title={t('account.staysTitle')}>
        <List keys={[...STAYS.map((k) => `account.${k}` as MessageKey), 'deletePage.staysLog']} />
      </Section>
      <Section id="how-long" title={t('deletePage.howLongTitle')}>
        <List keys={HOW_LONG.map((k) => `deletePage.howLong.${k}` as MessageKey)} />
      </Section>
    </article>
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
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-20 flex-col gap-3 rounded-hand bg-surface p-5 shadow-card"
    >
      <SectionHeading id={`${id}-title`}>{title}</SectionHeading>
      {children}
    </section>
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
