import {
  ACCOUNTS,
  balanced,
  capturePosting,
  disputePosting,
  nettingPosting,
  processingFeePosting,
  recoveryPosting,
  refundPosting,
  transferPosting,
  UnbalancedPostingError,
  type Entry,
} from './ledger.js';

const sum = (entries: Entry[]) => entries.reduce((s, e) => s + e.amountCents, 0);
const of = (entries: Entry[], account: string) =>
  entries.filter((e) => e.account === account).reduce((s, e) => s + e.amountCents, 0);

describe('ledger postings', () => {
  const event = 'e1';

  it('a capture owes the host their price and books the fee', () => {
    const p = capturePosting(event, 2200, 200);
    expect(sum(p)).toBe(0);
    expect(of(p, ACCOUNTS.clearing)).toBe(2200);
    expect(of(p, ACCOUNTS.hostPayable(event))).toBe(-2000);
    expect(of(p, ACCOUNTS.serviceFee)).toBe(-200);
  });

  it('a capture with no fee drops the zero line', () => {
    expect(capturePosting(event, 1000, 0)).toHaveLength(2);
  });

  it('every builder balances', () => {
    for (const p of [
      processingFeePosting(94),
      refundPosting(event, 2200, 200),
      refundPosting(event, 1000, 0),
      transferPosting(event, 1000),
      recoveryPosting(event, 500),
      disputePosting(2200),
      nettingPosting('a', 'b', 300),
    ]) {
      expect(sum(p)).toBe(0);
    }
  });

  it('capture, refund of the host part and the payout leave the host owed nothing', () => {
    const entries = [
      ...capturePosting(event, 2200, 200),
      ...capturePosting(event, 2200, 200),
      ...refundPosting(event, 2000, 0), // one attendee refunded minus the fee
      ...transferPosting(event, 2000),
    ];
    expect(of(entries, ACCOUNTS.hostPayable(event))).toBe(0);
    expect(of(entries, ACCOUNTS.serviceFee)).toBe(-400);
    expect(of(entries, ACCOUNTS.clearing)).toBe(400);
  });

  it('an early payout followed by a full refund leaves the host owing it', () => {
    const entries = [
      ...capturePosting(event, 2200, 200),
      ...transferPosting(event, 1000),
      ...refundPosting(event, 2200, 200),
    ];
    // The host was paid 1000 that attendees got back: they owe it (a debit balance).
    expect(of(entries, ACCOUNTS.hostPayable(event))).toBe(1000);
    const recovered = [...entries, ...recoveryPosting(event, 1000)];
    expect(of(recovered, ACCOUNTS.hostPayable(event))).toBe(0);
    expect(of(recovered, ACCOUNTS.clearing)).toBe(0);
  });

  it('refuses postings that do not balance', () => {
    expect(() => balanced([{ account: 'a', amountCents: 1 }])).toThrow(UnbalancedPostingError);
    expect(() =>
      balanced([
        { account: 'a', amountCents: 5 },
        { account: 'b', amountCents: -4 },
      ]),
    ).toThrow(/off by 1/);
    expect(() =>
      balanced([
        { account: 'a', amountCents: 0.5 },
        { account: 'b', amountCents: -0.5 },
      ]),
    ).toThrow(/whole cents/);
  });
});
