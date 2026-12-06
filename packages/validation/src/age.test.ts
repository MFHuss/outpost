import { describe, expect, it } from 'vitest';
import { ageOn, todayIn } from './age.js';
import { dateOfBirthSchema, profileSetupSchema } from './onboarding.js';

describe('ageOn', () => {
  it('counts a birthday that falls today', () => {
    expect(ageOn('2008-09-30', '2026-09-30')).toBe(18);
  });
  it('does not count a birthday that is tomorrow', () => {
    expect(ageOn('2008-10-01', '2026-09-30')).toBe(17);
  });
  it('handles 29 February birthdays in non-leap years', () => {
    expect(ageOn('2008-02-29', '2026-02-28')).toBe(17);
    expect(ageOn('2008-02-29', '2026-03-01')).toBe(18);
  });
});

describe('todayIn', () => {
  it('uses the Calgary calendar date, not UTC', () => {
    // 03:00 UTC on 1 October is still 30 September in Calgary (UTC-6 in summer time).
    expect(todayIn('America/Edmonton', new Date('2026-10-01T03:00:00Z'))).toBe('2026-09-30');
  });
});

describe('dateOfBirthSchema', () => {
  it('rejects impossible dates', () => {
    expect(dateOfBirthSchema.safeParse({ dateOfBirth: '2001-02-30' }).success).toBe(false);
  });
  it('accepts a real date', () => {
    expect(dateOfBirthSchema.safeParse({ dateOfBirth: '1990-06-15' }).success).toBe(true);
  });
});

describe('profileSetupSchema', () => {
  it('normalises the username to lowercase', () => {
    const parsed = profileSetupSchema.parse({ displayName: 'Maya', username: 'Maya_R' });
    expect(parsed.username).toBe('maya_r');
  });
  it('rejects usernames with spaces or double underscores', () => {
    expect(profileSetupSchema.safeParse({ displayName: 'A', username: 'maya r' }).success).toBe(
      false,
    );
    expect(profileSetupSchema.safeParse({ displayName: 'A', username: 'maya__r' }).success).toBe(
      false,
    );
  });
});
