import { describe, expect, it } from 'vitest';
import { containsLink } from './text.js';
import { venueBookingAskSchema } from './venues.js';

describe('containsLink', () => {
  it('finds schemes, www names and word.tld paths', () => {
    for (const s of [
      'see https://example.com',
      'HTTP://x.y',
      'mailto:priya@example.com',
      'go to www.example.com',
      'bit.ly/abc',
      'menu at vernshall.ca/menu',
    ]) {
      expect(containsLink(s), s).toBe(true);
    }
  });

  it('finds bare domains that mail apps turn into links', () => {
    for (const s of [
      'Confirm at verify-outpost.com',
      'Book via VernsHall.CA today',
      'calgary.events.co',
    ]) {
      expect(containsLink(s), s).toBe(true);
    }
  });

  it('leaves plain notes alone', () => {
    for (const s of [
      'We can bring our own games.',
      'Back room if free. 6:30 p.m. start',
      'Ask for Priya. Thanks!',
      'Board games and chili',
      'Bowness Park, e.g. the north shelter',
      'Bring snacks.Come early',
      'Mon.Fri. 7 p.m.',
    ]) {
      expect(containsLink(s), s).toBe(false);
    }
  });

  it('refuses a venue note with a link and keeps it to one line', () => {
    expect(venueBookingAskSchema.safeParse({ note: 'www.example.com' }).success).toBe(false);
    const ok = venueBookingAskSchema.parse({ note: 'Two\nlines' });
    expect(ok.note).toBe('Two lines');
    expect(ok.shareEmail).toBe(false);
  });
});
