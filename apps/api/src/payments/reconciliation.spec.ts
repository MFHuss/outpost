import type { BalanceLine } from './provider/types.js';
import { compare, nextRunAt, windowFor } from './reconciliation.js';

const start = new Date('2027-03-10T00:00:00Z');
const end = new Date('2027-03-11T00:00:00Z');
const at = (h: number) => new Date(start.getTime() + h * 3600_000);

let n = 0;
function tx(kind: string, externalId: string, entries: [string, number][], occurredAt = at(12)) {
  n += 1;
  return {
    id: `t${n}`,
    kind,
    eventId: 'e1',
    externalId,
    idempotencyKey: `${kind}:${n}`,
    memo: null,
    occurredAt,
    createdAt: occurredAt,
    entries: entries.map(([account, amountCents], i) => ({
      id: `t${n}e${i}`,
      transactionId: `t${n}`,
      account,
      amountCents,
      currency: 'CAD',
    })),
  } as never;
}
const line = (
  type: BalanceLine['type'],
  sourceId: string,
  amountCents: number,
  feeCents = 0,
  createdAt = at(12),
): BalanceLine =>
  ({
    id: `txn_${sourceId}`,
    type,
    sourceId,
    amountCents,
    feeCents,
    currency: 'cad',
    createdAt,
  }) as BalanceLine;

const capture = (id: string, amount: number, when = at(12)) =>
  tx(
    'capture',
    id,
    [
      ['platform_clearing', amount],
      ['host_payable:e1', -amount + 150],
      ['revenue:service_fee', -150],
    ],
    when,
  );
const fee = (id: string, cents: number, when = at(12)) =>
  tx(
    'fee',
    id,
    [
      ['stripe_fees', cents],
      ['platform_clearing', -cents],
    ],
    when,
  );

describe('reconciliation compare', () => {
  it('matches payments, fees and refunds', () => {
    const r = compare(
      { start, end },
      [line('payment', 'ch_1', 1650, 78), line('payment_refund', 're_1', -1500)],
      [
        capture('ch_1', 1650),
        fee('ch_1', 78),
        tx('refund', 're_1', [
          ['host_payable:e1', 1500],
          ['platform_clearing', -1500],
        ]),
      ],
    );
    expect(r.differences).toEqual([]);
    expect(r.provider).toMatchObject({
      lines: 2,
      paymentsCents: 1650,
      feesCents: 78,
      refundsCents: -1500,
    });
  });

  it('matches a refund the bank returned with the adjustment that reversed it', () => {
    const entries: [string, number][] = [
      ['platform_clearing', 1500],
      ['host_payable:e1', -1500],
    ];
    const returned = line('refund_failure', 're_1', 1500);
    expect(
      compare({ start, end }, [returned], [tx('adjustment', 're_1', entries)]).differences,
    ).toEqual([]);
    expect(compare({ start, end }, [returned], []).differences).toMatchObject([
      { kind: 'missing_in_ledger', what: 'refund', externalId: 're_1' },
    ]);
    expect(
      compare({ start, end }, [], [tx('adjustment', 're_1', entries)]).differences,
    ).toMatchObject([{ kind: 'missing_at_provider', what: 'refund', externalId: 're_1' }]);
  });

  it('reports what is missing on either side, and amounts that differ', () => {
    const r = compare(
      { start, end },
      [line('payment', 'ch_1', 1650, 78), line('payment', 'ch_2', 1650, 78)],
      [capture('ch_1', 1600), fee('ch_1', 78), capture('ch_3', 1650)],
    );
    expect(r.differences).toEqual(
      expect.arrayContaining([
        {
          kind: 'amount_differs',
          what: 'payment',
          externalId: 'ch_1',
          providerCents: 1650,
          ledgerCents: 1600,
        },
        { kind: 'missing_in_ledger', what: 'payment', externalId: 'ch_2', providerCents: 1650 },
        { kind: 'missing_in_ledger', what: 'fee', externalId: 'ch_2', providerCents: 78 },
        { kind: 'missing_at_provider', what: 'payment', externalId: 'ch_3', ledgerCents: 1650 },
      ]),
    );
    expect(r.differences).toHaveLength(4);
  });

  it('does not count items that straddle midnight', () => {
    const r = compare(
      { start, end },
      // ch_early: Stripe's line at 23:59 the day before, our posting at 00:01.
      [
        line('payment', 'ch_late', 1650, 78, at(23.99)),
        line('payment', 'ch_early', 1650, 0, at(-0.01)),
      ],
      [
        capture('ch_late', 1650, at(24.01)),
        fee('ch_late', 78, at(24.01)),
        capture('ch_early', 1650, at(0.01)),
      ],
    );
    expect(r.differences).toEqual([]);
    expect(r.provider.lines).toBe(1);
  });

  it('runs at 10:00 UTC on the previous UTC day', () => {
    expect(nextRunAt(new Date('2027-03-10T09:00:00Z'))).toEqual(new Date('2027-03-10T10:00:00Z'));
    expect(nextRunAt(new Date('2027-03-10T10:00:00Z'))).toEqual(new Date('2027-03-11T10:00:00Z'));
    expect(windowFor(new Date('2027-03-11T10:00:00Z'))).toEqual({ start, end });
  });
});
