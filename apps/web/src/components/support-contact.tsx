import { t } from '@outpost/i18n';

const link = 'font-semibold wrap-anywhere text-accent-pressed underline underline-offset-4';

/** "Questions? Write to us:" with the support address, or nothing while none is set. */
export function SupportContact({ email }: { email: string | undefined }) {
  if (!email) return null;
  return (
    <p className="text-text">
      {t('support.questions')}{' '}
      <a href={`mailto:${email}`} className={link}>
        {email}
      </a>
    </p>
  );
}

/** How to appeal a suspension (OQ-14, the app's line), or nothing while no address is set. */
export function AppealContact({ email }: { email: string | undefined }) {
  if (!email) return null;
  return (
    <a href={`mailto:${email}`} className={`${link} tap-link self-start`}>
      {t('suspended.appeal', { email })}
    </a>
  );
}
