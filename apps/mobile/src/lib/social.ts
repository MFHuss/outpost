// The rules behind the M4 screens (people, communities, open to plans, invites),
// kept free of React Native so they are unit-tested. They mirror apps/web.
import type { Schemas } from '@outpost/api-client';
import { t, type MessageKey } from '@outpost/i18n';

type Person = Schemas['PersonDto'];
type Viewer = Schemas['CommunityViewerDto'];

// Open to plans (2.2) ---------------------------------------------------------

export type UntilChoice = 'today' | 'tomorrow' | 'weekend' | 'week';
export const UNTIL_CHOICES: UntilChoice[] = ['today', 'tomorrow', 'weekend', 'week'];
const DAY_MS = 86_400_000;

/** 11:59 p.m. on the device's calendar day, `days` from `now`. */
function endOfDay(now: Date, days: number): Date {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(23, 59, 0, 0);
  return d;
}

/**
 * When "open to plans" ends. The API accepts up to 7 days ahead, so "a week"
 * stops ten minutes short. Worked out when the person taps save, not when the
 * screen opened, so a screen left open never sends a time in the past.
 */
export function untilFor(choice: UntilChoice, now = new Date()): string {
  switch (choice) {
    case 'today':
      return endOfDay(now, 0).toISOString();
    case 'tomorrow':
      return endOfDay(now, 1).toISOString();
    case 'weekend':
      // Sunday night; on a Sunday that is tonight.
      return endOfDay(now, (7 - now.getDay()) % 7).toISOString();
    case 'week':
      return new Date(now.getTime() + 7 * DAY_MS - 10 * 60_000).toISOString();
  }
}

// Communities (6.1 to 6.5) ----------------------------------------------------

export const isHostRole = (role: Viewer['role']) => role === 'owner' || role === 'host';

/** One line about friends who are members, only when there are any (never a made-up number). */
export function friendsLine(friends: Person[]): string | null {
  const first = friends[0];
  if (!first) return null;
  const name = first.displayName;
  return friends.length === 1
    ? t('community.friendsHere', { name, count: 1 })
    : t('community.friendsHereMore', { name, count: friends.length - 1 });
}

export function roleBadge(role: Viewer['role']): string | null {
  if (isHostRole(role)) return t('community.youHost');
  if (role === 'member') return t('community.following');
  if (role === 'pending') return t('community.requested');
  return null;
}

/** Hidden lists are for hosts only; "members" lists are for members. */
export function memberListVisible(
  visibility: Schemas['CommunityDetailDto']['memberListVisibility'],
  role: Viewer['role'],
): boolean {
  if (visibility === 'public') return true;
  if (isHostRole(role)) return true;
  return visibility === 'members' && role === 'member';
}

/** What the viewer may do to one row of the members list. Owners change roles; hosts remove members; only owners remove hosts; nobody removes an owner. */
export function memberActions(
  viewerRole: Viewer['role'],
  memberRole: Schemas['MemberDto']['role'],
  isSelf: boolean,
) {
  const hosting = isHostRole(viewerRole);
  const owner = viewerRole === 'owner';
  return {
    canChangeRole: owner && !isSelf && memberRole !== 'owner',
    canRemove: hosting && !isSelf && (memberRole === 'member' || (memberRole === 'host' && owner)),
  };
}

export function memberDetail(m: Pick<Schemas['MemberDto'], 'role' | 'friend'>): string | undefined {
  if (m.role === 'owner') return t('community.roleOwner');
  if (m.role === 'host') return t('community.roleHost');
  return m.friend ? t('community.friend') : undefined;
}

/** Communities the person follows or runs (the ones a private follow applies to). */
export const followedCommunities = <C extends { viewer: Viewer }>(list: C[]): C[] =>
  list.filter((c) => ['owner', 'host', 'member'].includes(c.viewer.role));

export function hiddenListMessage(
  visibility: Schemas['CommunityDetailDto']['memberListVisibility'],
): string {
  return visibility === 'hidden' ? t('community.hiddenList') : t('community.membersOnlyList');
}

// Privacy (9.2) ---------------------------------------------------------------

export type Visibility = Schemas['PrivacyDto']['defaultAttendanceVisibility'];

export const VISIBILITY_OPTIONS: { value: Visibility; label: MessageKey; help: MessageKey }[] = [
  { value: 'friends', label: 'privacy.defaultFriends', help: 'privacy.defaultFriendsHelp' },
  { value: 'public', label: 'privacy.defaultPublic', help: 'privacy.defaultPublicHelp' },
  { value: 'quiet', label: 'privacy.defaultQuiet', help: 'privacy.defaultQuietHelp' },
];

/** The tag categories the API accepts for "go quietly" (identity-communities.md). */
export const QUIET_CATEGORIES: { key: string; label: MessageKey }[] = [
  { key: 'faith', label: 'privacy.quietFaith' },
  { key: 'culture_heritage', label: 'privacy.quietCulture' },
  { key: 'identity', label: 'privacy.quietIdentity' },
  { key: 'language', label: 'privacy.quietLanguage' },
];

// People -----------------------------------------------------------------------

/**
 * Where a person's name goes, or null for a former member: their account is gone, the API
 * sends an empty username, and there is no profile to open. The web's ProfileLink does the same.
 */
export const profilePath = (username: string): string | null =>
  username ? `/u/${encodeURIComponent(username)}` : null;

// Invites (4.10) --------------------------------------------------------------

export type InviteState = Schemas['InvitableDto']['state'];

export const INVITE_STATE_LABEL: Record<Exclude<InviteState, 'can_invite'>, MessageKey> = {
  invited: 'invite.alreadyInvited',
  going: 'invite.alreadyGoing',
  muted_you: 'invite.mutedYou',
};

/** After sending, the named friends show as invited (a crew send changes nobody's row, as on the web). */
export function markInvited(
  states: Record<string, InviteState>,
  usernames: string[],
): Record<string, InviteState> {
  const next = { ...states };
  for (const u of usernames) next[u] = 'invited';
  return next;
}

export const toggleIn = (list: string[], value: string): string[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

/**
 * What the "Go quietly" toggle shows: the value being saved while a save is on its way,
 * otherwise the event's own value from the API. Never a copy taken when the page
 * first rendered, which could be from an old cache and say the wrong thing about who
 * can see the person's name.
 */
export function goQuietlyOn(
  visibility: Visibility,
  saving: { visibility: Visibility } | undefined,
): boolean {
  return (saving?.visibility ?? visibility) === 'quiet';
}

/**
 * What turning "Go quietly" off goes back to, as on the web: the last visibility seen that was
 * not quiet. The API does not say what it was before, so someone already quiet when the screen
 * opened goes back to friends only, the safe one.
 */
export function loudVisibility(
  visibility: Visibility,
  before: 'friends' | 'public' = 'friends',
): 'friends' | 'public' {
  return visibility === 'quiet' ? before : visibility;
}
