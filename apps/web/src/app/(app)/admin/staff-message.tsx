import { t, tDynamic } from '@outpost/i18n';
import { buttonStyles } from '@/components/button-styles';
import { FRESH_SIGN_IN_HREF } from '@/lib/staff-session';

/** What the API answers when a destructive action needs a newer sign-in (ADR 0054). */
const REAUTH = 'errors.api.recent_sign_in_required';

export type StaffMessage = { key: string; error: boolean };

/** The result line under a moderation action, with a way to sign in again when that is the fix. */
export function StaffMessageLine({ message }: { message?: StaffMessage }) {
  if (!message) return null;
  return (
    <div className="flex flex-col gap-2">
      <p
        role={message.error ? 'alert' : 'status'}
        className={`text-sm ${message.error ? 'text-danger' : 'text-text-muted'}`}
      >
        {tDynamic(message.key)}
      </p>
      {message.key === REAUTH && (
        <a
          href={FRESH_SIGN_IN_HREF}
          className={buttonStyles({ tone: 'secondary', className: 'self-start' })}
        >
          {t('admin.signInAgain.action')}
        </a>
      )}
    </div>
  );
}
