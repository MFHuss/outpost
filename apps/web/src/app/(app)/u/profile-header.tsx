import type { ReactNode } from 'react';
import { SealCheck } from '@phosphor-icons/react/dist/ssr';
import { t } from '@outpost/i18n';
import { PageTitle } from '@/components/surfaces';
import { ProfileAvatar } from './profile-avatar';

/**
 * Photo, name and one line about a person: the top of /you and of a profile (7.1). A name can be
 * 40 characters with no space in it, so it wraps anywhere, and when the text has no room beside
 * the photo (large text on a phone) it goes under it.
 */
export function ProfileHeader({
  name,
  avatarUrl,
  verified = false,
  children,
}: {
  name: string;
  avatarUrl?: string | null;
  verified?: boolean;
  /** The line under the name. */
  children: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center gap-4">
      <ProfileAvatar name={name} avatarUrl={avatarUrl} />
      <div className="min-w-0 flex-[1_1_10rem] wrap-anywhere">
        <PageTitle>
          {name}
          {verified && (
            <SealCheck
              weight="fill"
              className="ms-2 inline size-6 align-[-0.1em] text-info"
              aria-label={t('people.verified')}
            />
          )}
        </PageTitle>
        <p className="mt-1 text-text-muted">{children}</p>
      </div>
    </header>
  );
}
