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

  it('finds short ones people use for groups and pages', () => {
    for (const s of ['discord.gg', 'evil.ru', 'twitch.tv', 'forms.gle', 'linktr.eu']) {
      expect(containsLink(s), s).toBe(true);
    }
  });

  it('takes time in step with the length, whatever the text', () => {
    // Each made the old patterns start again from every character: seconds at 40 KB.
    const n = 200_000;
    for (const s of ['a-', 'a.', 'a+', '-', '.', 'a', 'a.aa', 'ab-.', 'www', 'tel']) {
      const text = s.repeat(n / s.length);
      const started = performance.now();
      containsLink(text);
      expect(performance.now() - started, s).toBeLessThan(500);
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
      'Doors 9.30, side door on St.Patrick',
      'Unit No.4, 9 Ave S.E.',
      'Bring photo.ID please',
    ]) {
      expect(containsLink(s), s).toBe(false);
    }
  });

  it('is strict on bare domains, sentences run together included', () => {
    // On purpose: this filter keeps links out of the emails we send venues, and mail
    // apps may link "verifyoutpost.Live". A false alarm costs a host one missing space.
    const table: [string, boolean][] = [
      ['Bring snacks.Me later', true],
      ['Thanks for the snacks.Me too', true],
      ['Come early.Us three will set up', true],
      ['Games at the hall.Live music after', true],
      ['verifyoutpost.Live', true],
      ['outpostlogin.Shop', true],
      ['Bring a co-op game', false],
      ['verify-outpost.com', true],
      ['Verify-Outpost.Com', true],
      ['Vernshall.Ca', true],
      ['VERNSHALL.ME', true],
      ['snacks.me', true],
      ['snacks.ME', true],
      ['my-snacks.Me', true],
      ['snacks1.Me', true],
      ['Book at VernsHall.Shop', true],
      ['Tickets at Outpost.Live', true],
      ['Calgary.Online', true],
      ['a.b.Me', true],
      ['see snacks.Me/menu', true],
      ['write to priya@example.com', true],
    ];
    for (const [s, link] of table) expect(containsLink(s), s).toBe(link);
  });

  it('refuses a venue note with a link and keeps it to one line', () => {
    expect(venueBookingAskSchema.safeParse({ note: 'www.example.com' }).success).toBe(false);
    const ok = venueBookingAskSchema.parse({ note: 'Two\nlines' });
    expect(ok.note).toBe('Two lines');
    expect(ok.shareEmail).toBe(false);
  });
});
