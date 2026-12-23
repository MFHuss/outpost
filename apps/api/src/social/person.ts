import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { t } from '@outpost/i18n';
import type { Media, Profile } from '../generated/prisma/client.js';
import type { MediaUrls } from '../media/media.js';

export class PersonDto {
  @ApiProperty() displayName!: string;
  @ApiProperty() username!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) avatarUrl!: string | null;
}

/** Profile fields every list of people needs, in one include. */
export const personSelect = {
  profile: {
    select: {
      displayName: true,
      username: true,
      avatarMedia: { select: { id: true, mime: true, moderationStatus: true } },
    },
  },
} as const;

/**
 * Whose name, photo or words others may see: `user: activeAccount` in a query
 * that lists people. Suspending someone leaves their friendships, memberships and
 * spots in place, so each list leaves them out itself, and they come back with
 * the account (API-13, B086, B117).
 */
export const activeAccount = { status: 'active' } as const;

type PersonProfile = Pick<Profile, 'displayName' | 'username'> & {
  avatarMedia: Pick<Media, 'id' | 'mime' | 'moderationStatus'> | null;
};

/**
 * A person whose profile is gone (deleted account) shows as "Former member". The empty username
 * tells the apps there is no profile page to link to.
 */
export function toPerson(profile: PersonProfile | null | undefined, urls: MediaUrls): PersonDto {
  if (!profile) return { displayName: t('account.formerMember'), username: '', avatarUrl: null };
  return {
    displayName: profile.displayName,
    username: profile.username,
    avatarUrl: urls.url(profile.avatarMedia),
  };
}
