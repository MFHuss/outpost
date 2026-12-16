import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/board';
import { buttonStyles } from '@/components/button-styles';
import { FRESH_SIGN_IN_HREF } from '@/lib/staff-session';

export const metadata = { title: t('admin.signInAgain.title') };

/**
 * Where the proxy sends a staff member whose console has locked (ADR 0054). It
 * never redirects on its own, so a sign-in that comes back stale cannot loop.
 */
export default function StaffSignInAgainPage() {
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageTitle>{t('admin.signInAgain.title')}</PageTitle>
      <p className="text-base text-text">{t('admin.signInAgain.body')}</p>
      {/* A plain link: /auth/sign-in is a route handler that redirects to Cognito. */}
      <a href={FRESH_SIGN_IN_HREF} className={buttonStyles({ className: 'self-start' })}>
        {t('admin.signInAgain.action')}
      </a>
    </div>
  );
}
