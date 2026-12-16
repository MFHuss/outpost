import { describe, expect, it } from 'vitest';
import { announcementSchema, communityInputSchema } from './communities.js';
import { cancelEventSchema, EVENT_TITLE_MAX, eventInputSchema, joinEventSchema } from './events.js';
import { profileSetupSchema } from './onboarding.js';
import { privatePlaceSchema } from './events.js';
import { profileUpdateSchema } from './profile.js';
import { containsLink, singleLine, stripBidi } from './text.js';
import { venueBookingAskSchema, vendorCreateSchema } from './venues.js';

const REMOVED = [
  '\u202a',
  '\u202b',
  '\u202c',
  '\u202d',
  '\u202e',
  '\u2066',
  '\u2067',
  '\u2068',
  '\u2069',
];
const KEPT = ['‍', '‌', '‎', '‏', '؜'];

describe('bidirectional controls', () => {
  it.each(REMOVED)('removes U+%j', (c) => {
    expect(stripBidi(`a${c}b`)).toBe('ab');
    expect(singleLine(`a${c}b`)).toBe('ab');
  });

  it.each(KEPT)('keeps joiners and marks (U+%j)', (c) => {
    expect(stripBidi(`a${c}b`)).toBe(`a${c}b`);
    expect(singleLine(`a${c}b`)).toBe(`a${c}b`);
  });

  it('leaves Arabic, Hebrew and Persian names unchanged', () => {
    for (const name of ['محمد علي', 'שרה כהן', 'فاطمه‌زهرا', 'Maya ‏כהן‎', 'أحمد؜']) {
      expect(stripBidi(name)).toBe(name);
      expect(profileSetupSchema.parse({ displayName: name, username: 'maya_r' }).displayName).toBe(
        name,
      );
    }
  });

  it('removes them from a mixed name and keeps the words', () => {
    const parsed = profileSetupSchema.parse({
      displayName: 'Sam \u202eשרה\u202c \u2067כהן\u2069',
      username: 'sam_k',
    });
    expect(parsed.displayName).toBe('Sam שרה כהן');
  });

  it('keeps emoji joined with joiners', () => {
    const family = '👨‍👩‍👧';
    expect(stripBidi(`Pizza ${family}\u202e`)).toBe(`Pizza ${family}`);
    expect(eventInputSchema.shape.title.parse(`${family} night\u202e`)).toBe(`${family} night`);
  });

  it('measures length after removal', () => {
    const padded = 'a'.repeat(EVENT_TITLE_MAX) + '\u202e'.repeat(20);
    expect(eventInputSchema.shape.title.parse(padded)).toHaveLength(EVENT_TITLE_MAX);
    expect(eventInputSchema.shape.title.safeParse('a'.repeat(EVENT_TITLE_MAX + 1)).success).toBe(
      false,
    );
  });

  it('counts text that was only such characters as empty', () => {
    expect(
      profileSetupSchema.safeParse({ displayName: '\u202e\u2066 ', username: 'sam_k' }).success,
    ).toBe(false);
    expect(announcementSchema.safeParse({ body: '\u202e\u202c' }).success).toBe(false);
    expect(venueBookingAskSchema.parse({ note: '\u202e' }).note).toBe('');
  });

  it('strips multi-line text and keeps its line breaks', () => {
    const body = 'Line one\u202e\nLine two\u2066\n\nLine three';
    expect(announcementSchema.parse({ body }).body).toBe('Line one\nLine two\n\nLine three');
    expect(cancelEventSchema.parse({ reason: 'Rain\u202e\nsorry' }).reason).toBe('Rain\nsorry');
    expect(joinEventSchema.parse({ note: 'Hi\u202e\nthere' }).note).toBe('Hi\nthere');
    const privateAddress = privatePlaceSchema.parse({
      address: '12 \u202e5 Ave SW',
      areaName: 'Beltline\u2066',
      lat: 51,
      lng: -114,
    });
    expect(privateAddress.address).toBe('12 5 Ave SW');
    expect(privateAddress.areaName).toBe('Beltline');
  });

  it('covers the other free-text fields', () => {
    expect(profileUpdateSchema.parse({ bio: 'Hello\u202e', pronouns: 'she\u2067/her' })).toEqual({
      bio: 'Hello',
      pronouns: 'she/her',
    });
    expect(profileUpdateSchema.parse({ displayName: 'Ma\u202eya' }).displayName).toBe('Maya');
    expect(vendorCreateSchema.shape.checkNote.parse(' Called\u202e ')).toBe('Called');
    const community = communityInputSchema.shape;
    expect(community.name.parse('Bike\u202e club')).toBe('Bike club');
    expect(community.description.parse('Rides\u2066 weekly')).toBe('Rides weekly');
  });

  it('is not fooled in containsLink', () => {
    for (const s of [
      'visit exam\u202eple.com',
      'visit example\u2066.com',
      'https:\u202e//example.org',
      'www\u2067.example',
      'go to example.com\u202e/pay',
    ]) {
      expect(containsLink(s), s).toBe(true);
    }
    for (const c of ['\u200b', '\u2060', '\ufeff', '\u00ad']) {
      expect(containsLink(`outpost.${c}com`), c).toBe(true);
      expect(containsLink(`out${c}post.com`), c).toBe(true);
      expect(containsLink(`https:/${c}/example.org`), c).toBe(true);
    }
    // The saved text keeps those characters; only the check ignores them.
    expect(stripBidi('outpost.\u200bcom')).toBe('outpost.\u200bcom');
    expect(containsLink('Pizza 👨‍👩‍👧 night, bring snacks.')).toBe(false);
    expect(containsLink('فاطمه‌زهرا and ‏שרה‎')).toBe(false);
    expect(containsLink('Bring snacks \u202e and games')).toBe(false);
    expect(venueBookingAskSchema.safeParse({ note: 'see exam\u202eple.com' }).success).toBe(false);
  });
});
