import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CaretRight } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { ActionButton } from '@/components/action-button';
import { Button } from '@/components/button';
import { LegalLinks, PrivacyContact } from '@/components/legal-links';
import { currentMe, serverApi } from '@/lib/api';
import { env } from '@/lib/env';
import { setBlocked, unblockById } from '../../social-actions';
import { PeopleList, PersonRow } from '../person-row';
import { DeleteAccount } from './delete-account';
import { EmailPrefs } from './email-prefs';
import { PolicyRecord } from './policy-record';
import { PrivacySettings, PrivateFollows } from './privacy-settings';
import { PageTitle, Paper, SectionHeading } from '@/components/surfaces';

export const metadata = { title: t('you.settings') };

function Card({
  title,
  body,
  children,
}: {
  title: string;
  body?: string;
  children: React.ReactNode;
}) {
  return (
    <Paper as="section" className="flex flex-col gap-3 p-5">
      <SectionHeading>{title}</SectionHeading>
      {body && <p className="text-sm text-text-muted">{body}</p>}
      {children}
    </Paper>
  );
}

/** A row that opens another settings page, with a rule above it when something comes before. */
function RowLink({
  href,
  title,
  help,
  rule = true,
}: {
  href: string;
  title: string;
  help: string;
  rule?: boolean;
}) {
  return (
    // The rule is on the box around the link: a corner radius would bend its ends.
    <div className={rule ? 'border-t border-border pt-4' : ''}>
      <Link
        href={href}
        className="flex items-center justify-between gap-3 rounded-md outline-none focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-info"
      >
        <span className="flex min-w-0 flex-col wrap-anywhere">
          <span className="font-semibold text-text">{title}</span>
          <span className="text-sm text-text-muted">{help}</span>
        </span>
        <CaretRight aria-hidden className="size-5 shrink-0 text-text-muted" />
      </Link>
    </div>
  );
}

/** Screens 9.2 privacy, 9.3 notifications, links to 9.4 and 9.6, 9.7 blocked and muted, 9.8 account. */
export default async function SettingsPage() {
  const me = await currentMe();
  if (!me?.profile) redirect('/onboarding');
  const api = await serverApi();
  const [
    { data: settings },
    { data: privacy },
    { data: communities },
    { data: people },
    { data: dataExport },
  ] = await Promise.all([
    api.GET('/v1/me/settings'),
    api.GET('/v1/me/privacy'),
    api.GET('/v1/communities/mine'),
    api.GET('/v1/me/people'),
    api.GET('/v1/me/data-export'),
  ]);
  const following = (communities ?? []).filter((c) =>
    ['owner', 'host', 'member'].includes(c.viewer.role),
  );

  return (
    <div className="flex flex-col gap-8">
      <PageTitle>{t('you.settings')}</PageTitle>

      <Card title={t('privacy.title')}>
        {privacy && <PrivacySettings privacy={privacy} />}
        <div className="flex flex-col gap-1 border-t border-border pt-4">
          <h3 className="text-base font-bold text-text">{t('privacy.privateFollowsLabel')}</h3>
          <p className="text-sm text-text-muted">{t('privacy.privateFollowsHelp')}</p>
          {communities && <PrivateFollows communities={following} />}
        </div>
        <RowLink
          href="/you/settings/private-interests"
          title={t('privacy.privateInterestsLink')}
          help={t('privacy.privateInterestsHelp')}
        />
        <RowLink
          href="/you/photos"
          title={t('recap.yourPhotos')}
          help={t('recap.yourPhotosHelp')}
        />
      </Card>

      <Card title={t('pay.moneyTitle')}>
        <RowLink
          href="/you/settings/payment-methods"
          title={t('pay.methodsTitle')}
          help={t('pay.methodsLinkHelp')}
          rule={false}
        />
        <RowLink
          href="/you/settings/payouts"
          title={t('pay.payoutsTitle')}
          help={t('pay.payoutsLinkHelp')}
        />
      </Card>

      <Card title={t('you.notificationsTitle')} body={t('you.notificationsBody')}>
        {/* A person with no saved choices gets {} (every email on); a failed read gets nothing. */}
        <EmailPrefs prefs={settings ? (settings.notificationPrefs ?? {}) : undefined} />
      </Card>

      <Card title={t('people.blockedAndMuted')} body={t('people.blockedAndMutedBody')}>
        <h3 className="text-base font-bold text-text">{t('people.blockedTab')}</h3>
        {!people ? null : people.blocked.length + people.blockedUnavailable.length === 0 ? (
          <p className="text-sm text-text-muted">{t('people.noBlocked')}</p>
        ) : (
          <PeopleList>
            {people.blocked.map((p) => (
              <PersonRow key={p.username} person={p}>
                <ActionButton action={setBlocked} args={[p.username, false]} tone="secondary">
                  {t('people.unblock')}
                </ActionButton>
              </PersonRow>
            ))}
            {/* No name or photo, whatever the reason the profile doesn't open (D002). */}
            {people.blockedUnavailable.map((id) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="text-text-muted">{t('people.unavailableAccount')}</span>
                <ActionButton action={unblockById} args={[id]} tone="secondary">
                  {t('people.unblock')}
                </ActionButton>
              </li>
            ))}
          </PeopleList>
        )}
        {people && (
          <p className="border-t border-border pt-3 text-sm text-text-muted">
            {people.mutedInviters > 0
              ? t('people.mutedCount', { count: people.mutedInviters })
              : t('people.noMuted')}
          </p>
        )}
      </Card>

      <Card title={t('you.account')}>
        <p className="wrap-anywhere text-text">
          <span className="text-sm text-text-muted">{t('you.email')}: </span>
          {me.email}
        </p>
        {/* Screen 9.10. Hidden while copies are switched off (OQ-5), so it promises nothing. */}
        {dataExport?.available && (
          <RowLink
            href="/you/settings/your-data"
            title={t('yourData.title')}
            help={t('yourData.linkHelp')}
          />
        )}
        <form action="/auth/sign-out" method="post">
          <Button type="submit" tone="secondary">
            {t('home.signOut')}
          </Button>
        </form>
        <div id="delete-account" className="flex flex-col gap-2 border-t border-border pt-4">
          <DeleteAccount username={me.profile.username} />
        </div>
      </Card>

      <Card title={t('legal.label')}>
        <LegalLinks nav={false} />
        <PrivacyContact email={env().PRIVACY_CONTACT_EMAIL} />
        <PolicyRecord />
      </Card>
    </div>
  );
}
