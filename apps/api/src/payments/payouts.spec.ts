import { accountStatus, earlyAmount } from './payouts.js';

describe('earlyAmount', () => {
  it('is a share of what the host is owed', () => {
    expect(earlyAmount(3000, 5000, 50000)).toBe(1500);
    expect(earlyAmount(3001, 5000, 50000)).toBe(1500);
  });
  it('is capped per event', () => {
    expect(earlyAmount(200_000, 5000, 50000)).toBe(50000);
  });
  it('is nothing when nothing is owed', () => {
    expect(earlyAmount(0, 5000, 50000)).toBe(0);
    expect(earlyAmount(-500, 5000, 50000)).toBe(0);
  });
});

describe('accountStatus', () => {
  const base = { id: 'acct_1', chargesEnabled: false, requirementsDue: [] };
  it('maps the provider account onto ours', () => {
    expect(accountStatus({ ...base, detailsSubmitted: false, payoutsEnabled: false })).toBe(
      'onboarding',
    );
    expect(accountStatus({ ...base, detailsSubmitted: true, payoutsEnabled: false })).toBe(
      'restricted',
    );
    expect(accountStatus({ ...base, detailsSubmitted: true, payoutsEnabled: true })).toBe('active');
  });
});
