import { describe, expect, it } from 'vitest';
import { communityInputSchema } from './communities.js';
import { eventInputSchema } from './events.js';
import { profileSetupSchema } from './onboarding.js';
import { profileUpdateSchema } from './profile.js';
import { singleLine } from './text.js';

describe('singleLine (security review API-12)', () => {
  it('turns control characters and line breaks into one space', () => {
    expect(singleLine('Board\rgames\u0007 night\u2028 at  the hall\u001b[31m')).toBe(
      'Board games night at the hall [31m',
    );
  });

  it('keeps ordinary text, accents and emoji as they are', () => {
    expect(singleLine('Café crawl, Kensington 🍰')).toBe('Café crawl, Kensington 🍰');
  });
});

describe('one-line fields strip control characters', () => {
  it('event titles', () => {
    const title = eventInputSchema.shape.title.parse('Trivia\r\nnight ');
    expect(title).toBe('Trivia night');
  });

  it('display names', () => {
    const parsed = profileSetupSchema.parse({ displayName: 'Maya\u0000\r', username: 'maya_r' });
    expect(parsed.displayName).toBe('Maya');
  });

  it('display names and pronouns edited later, as at onboarding (C021)', () => {
    const parsed = profileUpdateSchema.parse({
      displayName: 'Sam \u001b[31mSupport\r\nteam',
      pronouns: 'she/ her',
    });
    expect(parsed.displayName).toBe('Sam [31mSupport team');
    expect(parsed.pronouns).toBe('she/ her');
  });
});

describe('repeated tag ids are dropped (C022)', () => {
  const a = '01939a5e-0000-7000-8000-000000000001';
  const b = '01939a5e-0000-7000-8000-000000000002';

  it('on events, before the limit is counted', () => {
    expect(eventInputSchema.shape.tagIds.parse([a, a, b])).toEqual([a, b]);
    expect(eventInputSchema.shape.tagIds.parse(Array(9).fill(a))).toEqual([a]);
  });

  it('on communities', () => {
    expect(communityInputSchema.shape.tagIds.parse([b, b])).toEqual([b]);
  });
});

describe('usernames (security review API-14)', () => {
  it('refuses names that could pass for staff', () => {
    for (const username of ['admin', 'Outpost', 'support', 'outpost_team', 'moderator']) {
      expect(profileSetupSchema.safeParse({ displayName: 'A', username }).success).toBe(false);
    }
  });

  it('allows names that only contain a reserved word in the middle', () => {
    expect(
      profileSetupSchema.safeParse({ displayName: 'A', username: 'badminton_maya' }).success,
    ).toBe(true);
  });
});
