import { breachNoticeEmail, type BreachNoticeFacts } from './email-templates.js';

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
