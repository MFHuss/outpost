import { notFound } from 'next/navigation';
import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/surfaces';
import { buttonStyles } from '@/components/button-styles';
import { currentMe } from '@/lib/api';
import { freshSignInHref, isStaff } from '@/lib/staff-session';

export const metadata = { title: t('admin.signInAgain.title') };

/**
 * Where the proxy sends a staff member whose console has locked (ADR 0054). It
 * never redirects on its own, so a sign-in that comes back stale cannot loop.
 * Anyone who is not staff gets the same plain 404 as /admin does, because the
 * proxy locks by path and cannot tell a member from a moderator.
 */
export default async function StaffSignInAgainPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const me = await currentMe();
  if (!me || !isStaff(me.roles)) notFound();
  const { tab } = await searchParams;

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageTitle>{t('admin.signInAgain.title')}</PageTitle>
      <p className="text-base text-text">{t('admin.signInAgain.body')}</p>
      {/* A plain link: /auth/sign-in is a route handler that redirects to Cognito. */}
      <a href={freshSignInHref(tab)} className={buttonStyles({ className: 'self-start' })}>
        {t('admin.signInAgain.action')}
      </a>
    </div>
  );
}
