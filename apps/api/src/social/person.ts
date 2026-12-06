import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

type PersonProfile = Pick<Profile, 'displayName' | 'username'> & {
  avatarMedia: Pick<Media, 'id' | 'mime' | 'moderationStatus'> | null;
};

/** A person whose profile is gone (deleted account) shows as "Former member". */
export function toPerson(profile: PersonProfile | null | undefined, urls: MediaUrls): PersonDto {
  if (!profile) return { displayName: '', username: '', avatarUrl: null };
  return {
    displayName: profile.displayName,
    username: profile.username,
    avatarUrl: urls.url(profile.avatarMedia),
  };
}
