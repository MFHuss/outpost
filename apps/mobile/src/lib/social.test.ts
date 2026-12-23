import { describe, expect, it } from 'vitest';
import {
  followedCommunities,
  friendsLine,
  goQuietlyOn,
  loudVisibility,
  markInvited,
  memberActions,
  memberDetail,
  memberListVisible,
  profilePath,
  roleBadge,
  toggleIn,
  untilFor,
} from './social';

const person = (name: string) => ({ displayName: name, username: name.toLowerCase() });

describe('goQuietlyOn', () => {
  it("follows the event's value when it changes (an old cache, then a refetch)", () => {
    expect(goQuietlyOn('friends', undefined)).toBe(false);
    expect(goQuietlyOn('quiet', undefined)).toBe(true);
  });

  it('shows the value being saved until the save and refetch finish', () => {
    expect(goQuietlyOn('friends', { visibility: 'quiet' })).toBe(true);
    expect(goQuietlyOn('quiet', { visibility: 'friends' })).toBe(false);
  });

  it('goes back to what it was before, and to friends only when that is not known', () => {
    const before = loudVisibility('public');
    expect(loudVisibility('quiet', before)).toBe('public');
    expect(loudVisibility('friends', before)).toBe('friends');
    expect(loudVisibility('quiet')).toBe('friends');
  });
});

describe('untilFor', () => {
  // Wednesday 2026-12-09, 3 p.m. on the device clock.
  const wed = new Date(2026, 11, 9, 15, 0, 0);

  it('tonight and tomorrow night end at 11:59 p.m.', () => {
    const today = new Date(untilFor('today', wed));
    expect([today.getDate(), today.getHours(), today.getMinutes()]).toEqual([9, 23, 59]);
    const tomorrow = new Date(untilFor('tomorrow', wed));
    expect([tomorrow.getDate(), tomorrow.getHours()]).toEqual([10, 23]);
  });

  it('the weekend ends Sunday night, and on a Sunday that is tonight', () => {
    const sunday = new Date(untilFor('weekend', wed));
    expect(sunday.getDay()).toBe(0);
    expect(sunday.getDate()).toBe(13);
    const onSunday = new Date(untilFor('weekend', new Date(2026, 11, 13, 9, 0)));
    expect(onSunday.getDate()).toBe(13);
  });

  it('a week stops ten minutes short of the API limit', () => {
    const ms = new Date(untilFor('week', wed)).getTime() - wed.getTime();
    expect(ms).toBe(7 * 86_400_000 - 10 * 60_000);
  });
});

describe('communities', () => {
  it('words friends who are members, and says nothing when there are none', () => {
    expect(friendsLine([])).toBeNull();
    expect(friendsLine([person('Maya')])).toBe('Maya is a member');
    expect(friendsLine([person('Maya'), person('Sam')])).toBe(
      'Maya and 1 other friend are members',
    );
    expect(friendsLine([person('Maya'), person('Sam'), person('Ines')])).toBe(
      'Maya and 2 other friends are members',
    );
  });

  it('badges follow the viewer role', () => {
    expect(roleBadge('owner')).toBe('You host this community');
    expect(roleBadge('member')).toBe('Following');
    expect(roleBadge('pending')).toBe('Request sent');
    expect(roleBadge('none')).toBeNull();
  });

  it('member lists: hidden is for hosts, members lists are for members', () => {
    expect(memberListVisible('public', 'none')).toBe(true);
    expect(memberListVisible('members', 'none')).toBe(false);
    expect(memberListVisible('members', 'pending')).toBe(false);
    expect(memberListVisible('members', 'member')).toBe(true);
    expect(memberListVisible('hidden', 'member')).toBe(false);
    expect(memberListVisible('hidden', 'host')).toBe(true);
  });

  it('owners change roles; hosts remove members; only owners remove hosts; nobody removes an owner', () => {
    expect(memberActions('owner', 'host', false)).toEqual({ canChangeRole: true, canRemove: true });
    expect(memberActions('owner', 'owner', false)).toEqual({
      canChangeRole: false,
      canRemove: false,
    });
    expect(memberActions('host', 'member', false)).toEqual({
      canChangeRole: false,
      canRemove: true,
    });
    expect(memberActions('host', 'host', false).canRemove).toBe(false);
    expect(memberActions('host', 'member', true).canRemove).toBe(false);
    expect(memberActions('member', 'member', false)).toEqual({
      canChangeRole: false,
      canRemove: false,
    });
  });

  it('labels hosts, then friends', () => {
    expect(memberDetail({ role: 'owner', friend: true })).toBe('Founder');
    expect(memberDetail({ role: 'host', friend: false })).toBe('Host');
    expect(memberDetail({ role: 'member', friend: true })).toBe('Friend');
    expect(memberDetail({ role: 'member', friend: false })).toBeUndefined();
  });

  it('private follows apply to communities you follow or run', () => {
    const c = (role: 'owner' | 'host' | 'member' | 'pending' | 'none') => ({
      viewer: { role, privateFollow: false },
    });
    expect(followedCommunities([c('owner'), c('pending'), c('none'), c('member')])).toHaveLength(2);
  });
});

describe('invites', () => {
  it('marks only the people just invited', () => {
    const next = markInvited({ a: 'can_invite', b: 'can_invite', c: 'going' }, ['a']);
    expect(next).toEqual({ a: 'invited', b: 'can_invite', c: 'going' });
  });

  it('toggles a pick', () => {
    expect(toggleIn(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleIn(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('profilePath', () => {
  it('opens a profile, and nothing for a former member, whose username is empty', () => {
    expect(profilePath('sam')).toBe('/u/sam');
    expect(profilePath('')).toBeNull();
  });
});
