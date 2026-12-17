import { refundSettledPosting } from './ledger.js';
import { settleTxOptions } from './settle-tx.js';
import { parseSettleRefundArgs } from './settle-refund.js';

const ID = '01890a5d-ac96-774b-bcce-b302099a8057';

describe('settle-refund arguments', () => {
  it('reads the refund, who paid and why', () => {
    expect(
      parseSettleRefundArgs([ID, '--paid-by', 'host', '--reason', ' Cash at the door ']),
    ).toEqual({ refundId: ID, paidBy: 'host', reason: 'Cash at the door' });
  });

  it('reads a check-only run, which needs no payer or reason', () => {
    expect(parseSettleRefundArgs([ID, '--check-only'])).toEqual({ refundId: ID, checkOnly: true });
  });

  it.each([
    ['no refund', ['--paid-by', 'host', '--reason', 'x']],
    ['not an id', ['refund-1', '--paid-by', 'host', '--reason', 'x']],
    ['nobody paid', [ID, '--reason', 'x']],
    ['an unknown payer', [ID, '--paid-by', 'guest', '--reason', 'x']],
    ['no reason', [ID, '--paid-by', 'host']],
    ['a blank reason', [ID, '--paid-by', 'host', '--reason', '  ']],
    ['an unknown flag', [ID, '--paid-by', 'host', '--reason', 'x', '--force']],
    ['a check that would also record', [ID, '--check-only', '--paid-by', 'host', '--reason', 'x']],
  ])('refuses %s', (_name, args) => {
    expect(parseSettleRefundArgs(args)).toBeNull();
  });
});

describe('the posting for a refund settled by hand', () => {
  const sums = (paidBy: 'outpost' | 'host', amount: number, fee: number) => {
    const by: Record<string, number> = {};
    for (const e of refundSettledPosting('e1', amount, fee, paidBy)) {
      by[e.account] = (by[e.account] ?? 0) + e.amountCents;
    }
    return by;
  };

  it('paid by Outpost: the host and the fee carry the refund, Outpost is out the cash', () => {
    expect(sums('outpost', 1650, 150)).toEqual({
      'host_payable:e1': 1500,
      'revenue:service_fee': 150,
      outside_provider: -1650,
    });
  });

  it('paid by the host: they are due their share again, and the fee they covered', () => {
    expect(sums('host', 1650, 150)).toEqual({
      'host_payable:e1': -150,
      'revenue:service_fee': 150,
    });
    expect(sums('host', 1500, 0)).toEqual({ 'host_payable:e1': 0 });
  });
});

it('the limit for settling spots grows with their number, up to five minutes', () => {
  expect(settleTxOptions(0).timeout).toBe(10_000);
  expect(settleTxOptions(100).timeout).toBe(35_000);
  expect(settleTxOptions(100_000).timeout).toBe(300_000);
});
