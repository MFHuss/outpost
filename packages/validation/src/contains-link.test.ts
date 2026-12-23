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

  it('lets a phone number with its label through, and no other scheme', () => {
    for (const s of [
      'Tel: 403-555-0100',
      'tel:+14035550100',
      'Late? SMS: (403) 555-0100',
      'Tel: ask at the desk',
    ]) {
      expect(containsLink(s), s).toBe(false);
    }
    for (const s of [
      'tel:example',
      'mailto:403@example',
      'mailto: priya',
      'javascript:1',
      'data:1,x',
      'tel://4035550100',
      'Tel: 403-555-0100 or evil.com',
    ]) {
      expect(containsLink(s), s).toBe(true);
    }
  });

  it('allows a missing space only where it cannot be a name', () => {
    const table: [string, boolean][] = [
      ['Doors at 7.Live music after', false],
      ['From 6:30.Live music after', false],
      ['9 Ave.NW/Centre St', false],
      ['Centre St.SW/4 Ave', false],
      ['9 Ave.SE/Centre St', false],
      ['17th St.NE/Edmonton Trail', false],
      // Still a name, however it is dressed.
      ['at 7.live', true],
      ['at 7.Live', true],
      ['at 7.Live.com now', true],
      ['at 7.LIVE now', true],
      ['at 777.Live music', true],
      ['ave.se/menu', true],
      ['9 my-ave.SE/menu', true],
      ['shop.SE/menu', true],
      ['9 Ave.SE/evil.com', true],
      ['at 7.Live music at evil.com', true],
      // Refused on purpose: each is also a real name, or can't be told from one.
      ['ASP.NET meetup', true],
      ['Centre St.SE/4 Ave', true],
    ];
    for (const [s, link] of table) expect(containsLink(s), s).toBe(link);
  });

  it('takes time in step with the length, whatever the text', () => {
    // Each made the old patterns start again from every character: seconds at 40 KB.
    const n = 200_000;
    for (const s of [
      'a-',
      'a.',
      'a+',
      '-',
      '.',
      'a',
      'a.aa',
      'ab-.',
      'www',
      'tel',
      'tel: ',
      'at 7.Aa',
      '1',
      '9 Ave.',
    ]) {
      const text = s.repeat(n / s.length);
      const started = Date.now();
      containsLink(text);
      expect(Date.now() - started, s).toBeLessThan(500);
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
