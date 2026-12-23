import { t } from '@outpost/i18n';
import { requestText, shownTitle, sizeText, type RequestFacts } from './request-text.js';
import { venueEmail } from './vendor-email.js';

// Sat, Jan 16 2027, 6:30 p.m. to 9:00 p.m. in Calgary (UTC-7).
const facts: RequestFacts = {
  venueName: "Vern's Hall",
  hostName: 'Priya',
  eventTitle: 'Board games and chili',
  startsAt: new Date('2027-01-17T01:30:00Z'),
  endsAt: new Date('2027-01-17T04:00:00Z'),
  timezone: 'America/Edmonton',
  partyMin: 9,
  partyMax: 13,
  peopleSoFar: 7,
  hostNote: 'We can bring our own games.',
  hostEmail: null,
  respondBy: new Date('2027-01-16T02:00:00Z'),
  goNoGoAt: null,
  revision: 1,
};

const all = (r: ReturnType<typeof requestText>) => [r.subject, ...r.body, ...r.tail].join('\n');

describe('requestText (ADR 0049)', () => {
  it('gives a range with hosts included, and one size when min equals max', () => {
    expect(sizeText(9, 13)).toContain('9');
    expect(sizeText(9, 13)).toContain('13');
    expect(sizeText(6, 6)).toBe('6');
    const r = requestText(facts);
    expect(r.subject).toContain('Sat, Jan 16');
    expect(all(r)).toMatch(/hosts included/);
    expect(all(r)).toContain('7');
    expect(requestText({ ...facts, partyMin: 6, partyMax: 6 }).subject).not.toMatch(
      /\bto\b.*\bto\b/,
    );
  });

  it("shows the host's email only when shared, and changes the cost line with it", () => {
    const hidden = requestText(facts);
    const shared = requestText({ ...facts, hostEmail: 'priya@example.com' });
    expect(all(hidden)).not.toContain('priya@example.com');
    expect(all(shared)).toContain('priya@example.com');
    expect(hidden.tail[1]).not.toBe(shared.tail[1]);
  });

  it('says "an event" for a link-like or missing title', () => {
    expect(shownTitle('Board games and chili')).toBe('Board games and chili');
    expect(shownTitle('www.example.com/free')).not.toContain('example');
    expect(shownTitle('')).not.toBe('');
    expect(all(requestText({ ...facts, eventTitle: 'see https://x.example' }))).not.toContain(
      'https://x.example',
    );
  });

  it('marks a changed request and a paid event', () => {
    const changed = requestText({ ...facts, revision: 2 });
    expect(changed.subject).not.toBe(requestText(facts).subject);
    const paid = requestText({ ...facts, goNoGoAt: new Date('2027-01-15T02:00:00Z') });
    expect(paid.body.length).toBe(requestText(facts).body.length + 1);
  });

  it('never uses an em dash', () => {
    const emDash = String.fromCharCode(0x2014);
    for (const r of [
      requestText(facts),
      requestText({ ...facts, revision: 3, reminder: true, hostEmail: 'p@example.com' }),
      requestText({ ...facts, goNoGoAt: new Date('2027-01-15T02:00:00Z') }),
    ]) {
      expect(all(r)).not.toContain(emDash);
    }
  });

  it('says "1 person", not "1 people", in the head-count notices', () => {
    for (const key of ['venueEmail.go', 'venueEmail.count', 'venueEmail.countSubject'] as const) {
      expect(t(key, { count: 1 })).toMatch(/\b1 person\b/);
      expect(t(key, { count: 1 })).not.toMatch(/1 people/);
      expect(t(key, { count: 3 })).toMatch(/3 people/);
    }
  });

  it('escapes every value in the HTML', () => {
    const r = requestText({ ...facts, eventTitle: '<b>Chili</b>', hostNote: '"x" & <script>' });
    const email = venueEmail({
      to: 'venue@example.com',
      subject: r.subject,
      paragraphs: r.body,
      tail: r.tail,
      buttons: [{ label: 'Yes', url: 'https://outpost.example/venue/answer/t?a=yes&x="1"' }],
      venueName: '<Vern>',
      footerUrl: 'https://outpost.example/venue/answer/t',
    });
    expect(email.html).not.toContain('<b>Chili');
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('<Vern>');
    expect(email.html).toContain('&lt;b&gt;Chili');
    expect(email.text).toContain('<b>Chili</b>');
  });
});
