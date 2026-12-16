import { describe, expect, it } from 'vitest';
import { announcementSchema, communityInputSchema } from './communities.js';
import { cancelEventSchema, EVENT_TITLE_MAX, eventInputSchema, joinEventSchema } from './events.js';
import { profileSetupSchema } from './onboarding.js';
import { privatePlaceSchema } from './events.js';
import { profileUpdateSchema } from './profile.js';
import { containsLink, singleLine, stripBidi } from './text.js';
import { venueBookingAskSchema, vendorCreateSchema } from './venues.js';

const REMOVED = ['‪', '‫', '‬', '‭', '‮', '⁦', '⁧', '⁨', '⁩'];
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
      displayName: 'Sam ‮שרה‬ ⁧כהן⁩',
      username: 'sam_k',
    });
    expect(parsed.displayName).toBe('Sam שרה כהן');
  });

  it('keeps emoji joined with joiners', () => {
    const family = '👨‍👩‍👧';
    expect(stripBidi(`Pizza ${family}‮`)).toBe(`Pizza ${family}`);
    expect(eventInputSchema.shape.title.parse(`${family} night‮`)).toBe(`${family} night`);
  });

  it('measures length after removal', () => {
    const padded = 'a'.repeat(EVENT_TITLE_MAX) + '‮'.repeat(20);
    expect(eventInputSchema.shape.title.parse(padded)).toHaveLength(EVENT_TITLE_MAX);
    expect(eventInputSchema.shape.title.safeParse('a'.repeat(EVENT_TITLE_MAX + 1)).success).toBe(
      false,
    );
  });

  it('counts text that was only such characters as empty', () => {
    expect(profileSetupSchema.safeParse({ displayName: '‮⁦ ', username: 'sam_k' }).success).toBe(
      false,
    );
    expect(announcementSchema.safeParse({ body: '‮‬' }).success).toBe(false);
    expect(venueBookingAskSchema.parse({ note: '‮' }).note).toBe('');
  });

  it('strips multi-line text and keeps its line breaks', () => {
    const body = 'Line one‮\nLine two⁦\n\nLine three';
    expect(announcementSchema.parse({ body }).body).toBe('Line one\nLine two\n\nLine three');
    expect(cancelEventSchema.parse({ reason: 'Rain‮\nsorry' }).reason).toBe('Rain\nsorry');
    expect(joinEventSchema.parse({ note: 'Hi‮\nthere' }).note).toBe('Hi\nthere');
    const privateAddress = privatePlaceSchema.parse({
      address: '12 ‮5 Ave SW',
      areaName: 'Beltline⁦',
      lat: 51,
      lng: -114,
    });
    expect(privateAddress.address).toBe('12 5 Ave SW');
    expect(privateAddress.areaName).toBe('Beltline');
  });

  it('covers the other free-text fields', () => {
    expect(profileUpdateSchema.parse({ bio: 'Hello‮', pronouns: 'she⁧/her' })).toEqual({
      bio: 'Hello',
      pronouns: 'she/her',
    });
    expect(profileUpdateSchema.parse({ displayName: 'Ma‮ya' }).displayName).toBe('Maya');
    expect(vendorCreateSchema.shape.checkNote.parse(' Called‮ ')).toBe('Called');
    const community = communityInputSchema.shape;
    expect(community.name.parse('Bike‮ club')).toBe('Bike club');
    expect(community.description.parse('Rides⁦ weekly')).toBe('Rides weekly');
  });

  it('is not fooled in containsLink', () => {
    for (const s of [
      'visit exam‮ple.com',
      'visit example⁦.com',
      'https:‮//example.org',
      'www⁧.example',
      'go to example.com‮/pay',
    ]) {
      expect(containsLink(s), s).toBe(true);
    }
    expect(containsLink('Bring snacks ‮ and games')).toBe(false);
    expect(venueBookingAskSchema.safeParse({ note: 'see exam‮ple.com' }).success).toBe(false);
  });
});
