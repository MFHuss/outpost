import { EMAIL_COLORS } from './email-layout.js';
import { breachNoticeEmail, plainEmail, type BreachNoticeFacts } from './email-templates.js';

// SOC-APP-19: the breach notice template states only the facts it is given.
const facts: BreachNoticeFacts = {
  to: 'maya@example.com',
  name: 'Maya',
  discoveredOn: 'March 4, 2027',
  whatHappened: 'a copy of part of our member list was downloaded by someone outside Outpost.',
  informationAffected: 'your email address and display name',
  period: 'accounts created before March 1, 2027',
  actionsTaken: 'we closed the access that was used and checked every other account.',
  stepsForYou: 'watch for emails pretending to be from Outpost.',
  privacyContact: 'privacy@outpost.example',
  signedBy: 'Sam Lee',
  reportedToCommissioners: true,
};

describe('the look of an email', () => {
  const channel = (hex: string, at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (hex: string) =>
    0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it.each(Object.entries(EMAIL_COLORS))('is readable in %s', (_name, c) => {
    for (const [fg, bg] of [
      [c.text, c.canvas],
      [c.text, c.surface],
      [c.muted, c.canvas],
      [c.muted, c.surface],
      [c.onAccent, c.accent],
    ] as const) {
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('escapes the words and the link, and leaves the button out when there is none', () => {
    const opts = {
      to: 'maya@example.com',
      subject: 'Hello',
      paragraphs: ['<i>Hi</i>'],
      settingsUrl: 'https://outpost.example/settings',
    };
    const link = { label: '<b>Open</b>', url: 'https://outpost.example/?a="b"' };
    const { html } = plainEmail({ ...opts, link });
    expect(html).toContain('&lt;i&gt;Hi&lt;/i&gt;');
    expect(html).toContain('&lt;b&gt;Open&lt;/b&gt;');
    expect(html).toContain('href="https://outpost.example/?a=&quot;b&quot;"');
    expect(plainEmail(opts).html).not.toContain('<a ');
  });
});

describe('breachNoticeEmail', () => {
  it('puts every fact into the runbook wording, in text and escaped HTML', () => {
    const email = breachNoticeEmail({ ...facts, name: 'Maya <b>' });
    expect(email.subject).toBe('Something happened to your Outpost information');
    expect(email.text).toContain(
      'On March 4, 2027, we found that a copy of part of our member list was downloaded by someone outside Outpost. This affected your email address and display name, from accounts created before March 1, 2027.',
    );
    expect(email.text).toContain('write to privacy@outpost.example.');
    expect(email.text).toContain('Sam Lee, Privacy Officer, Outpost');
    expect(email.html).toContain('Maya &lt;b&gt;');
    expect(email.html).not.toContain('<b>');
    expect(email.text).not.toContain(String.fromCharCode(0x2014));
  });

  it('only says the commissioners were told when they were', () => {
    expect(breachNoticeEmail(facts).text).toContain('Privacy Commissioner of Canada');
    expect(breachNoticeEmail({ ...facts, reportedToCommissioners: false }).text).not.toContain(
      'Commissioner',
    );
  });

  it('refuses to build a notice with a missing fact', () => {
    expect(() => breachNoticeEmail({ ...facts, period: ' ', privacyContact: '' })).toThrow(
      /period, privacyContact/,
    );
  });
});
