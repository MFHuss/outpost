import { describe, expect, it } from 'vitest';
import type { Schemas } from '@outpost/api-client';
import { t } from '@outpost/i18n';
import {
  cancelView,
  eventGone,
  goNoGoLine,
  impactLine,
  impactQueryFor,
  isLiveNow,
  payoutRows,
  safeErrorCode,
  webRowUrl,
  webRows,
} from './manage-state';

type Payout = Schemas['PayoutDto'];

const price = {
  allInCents: 1575,
  priceCents: 1500,
  serviceFeeCents: 75,
  refundPolicy: 'full_until_48h' as const,
  currency: 'CAD',
  goNoGoAt: '2026-12-20T18:00:00.000Z',
};
const spots = { min: 4, max: 12, taken: 2, open: 10 };

describe('go/no-go line', () => {
  it('says what has to happen by when while the event is open', () => {
    const line = goNoGoLine({ status: 'open', price, spots }, 'America/Edmonton');
    expect(line?.key).toBe('pay.happensIf');
    expect(line?.values?.min).toBe(4);
    expect(typeof line?.values?.when).toBe('string');
  });
  it('has a line once decided, and none for a free event', () => {
    expect(goNoGoLine({ status: 'confirmed', price, spots })?.key).toBe('manage.confirmedPaid');
    expect(goNoGoLine({ status: 'not_happening', price, spots })?.key).toBe('pay.notHappening');
    expect(goNoGoLine({ status: 'open', price: null, spots })).toBeNull();
    expect(goNoGoLine({ status: 'cancelled_by_host', price, spots })).toBeNull();
  });
});

describe('cancel view', () => {
  const base = { status: 'open' as const, paid: true, primaryHost: true, going: 3 };
  const impact = { refunded: 2, refundCents: 3150, released: 1 };

  it('waits for the money impact before a paid event can be cancelled', () => {
    expect(cancelView({ ...base, impact: { status: 'pending' } }).kind).toBe('impactLoading');
    expect(cancelView({ ...base, impact: { status: 'error' } }).kind).toBe('impactFailed');
    const v = cancelView({ ...base, impact: { status: 'success', data: impact } });
    expect(v.kind).toBe('paid');
    if (v.kind === 'paid') {
      expect(v.impact.key).toBe('pay.cancelImpact');
      // No count of holds: it is not checked when the cancel goes through, so it can be old.
      expect(v.impact.values).toEqual({ count: 2, refunded: 2, amount: '$31.50' });
    }
  });
  it('says "1 person" when one person is refunded', () => {
    const line = impactLine({ refunded: 1, refundCents: 1575, released: 0 }, 'confirmed');
    expect(t(line.key, line.values)).toContain('1 person, $15.75');
  });
  it('does not trust an impact fetched before this open, or while it refetches', () => {
    const q = {
      data: impact,
      isError: false,
      isFetching: false,
      dataUpdatedAt: 1000,
      openedAt: 2000,
    };
    expect(impactQueryFor(q).status).toBe('pending'); // reopened: the old figure
    expect(impactQueryFor({ ...q, isFetching: true, dataUpdatedAt: 3000 }).status).toBe('pending');
    expect(impactQueryFor({ ...q, dataUpdatedAt: 2000 }).status).toBe('success');
    expect(impactQueryFor({ ...q, data: undefined, dataUpdatedAt: 0 }).status).toBe('pending');
    expect(impactQueryFor({ ...q, isError: true }).status).toBe('error');
  });
  it('says nobody was charged when nothing is refunded, only while the event is open', () => {
    const none = { refunded: 0, refundCents: 0, released: 2 };
    expect(impactLine(none, 'open').key).toBe('pay.cancelImpactNone');
    // Confirmed: a capture can still be on its way, so "nobody has been charged" may not hold.
    expect(impactLine(none, 'confirmed').key).toBe('pay.cancelImpactNoneConfirmed');
  });
  it('gives a co-host no cancel button on a paid event, because the impact is the host only', () => {
    expect(cancelView({ ...base, primaryHost: false, impact: { status: 'error' } }).kind).toBe(
      'hostOnly',
    );
  });
  it('cancels a free event with the count of people told, and nothing once it is over', () => {
    expect(cancelView({ ...base, paid: false, impact: { status: 'pending' } })).toEqual({
      kind: 'free',
      going: 3,
    });
    for (const status of ['draft', 'cancelled_by_host', 'completed', 'not_happening'] as const) {
      expect(cancelView({ ...base, status, impact: { status: 'pending' } }).kind).toBe('none');
    }
  });
});

describe('payout rows', () => {
  const p = (over: Partial<Payout> & { eventId?: string }): Payout => ({
    id: 'p1',
    event: {
      id: over.eventId ?? 'e1',
      title: 'Pottery',
      slug: 'pottery',
      startsAt: '2026-12-20T18:00:00Z',
    },
    part: 'final',
    amountCents: 4000,
    reversedCents: 0,
    currency: 'CAD',
    status: 'paid',
    createdAt: '2026-12-21T18:00:00Z',
    ...over,
  });
  it('keeps this event only and nets out reversals', () => {
    const rows = payoutRows(
      [
        p({ id: 'a', part: 'early', amountCents: 2000, reversedCents: 500, status: 'pending' }),
        p({ id: 'b', eventId: 'other' }),
        p({ id: 'c' }),
      ],
      'e1',
    );
    expect(rows.rows.map((r) => [r.id, r.netCents, r.part, r.status])).toEqual([
      ['a', 1500, 'early', 'pending'],
      ['c', 4000, 'final', 'paid'],
    ]);
    expect(rows.unknown).toBe(false);
  });
  it('does not claim "no payouts" when the capped history may be missing this event', () => {
    const full = Array.from({ length: 100 }, (_, i) => p({ id: `x${i}`, eventId: 'other' }));
    expect(payoutRows(full, 'e1')).toEqual({ rows: [], unknown: true });
    expect(payoutRows(full.slice(1), 'e1')).toEqual({ rows: [], unknown: false });
  });
});

describe('website rows', () => {
  const ev = {
    status: 'open' as const,
    endsAt: new Date(Date.now() + 86400e3).toISOString(),
    visibility: 'open' as const,
    seriesId: null,
  };
  it('offers edit for a live event and nothing for a finished one', () => {
    expect(webRows(ev, 0).map((r) => r.kind)).toEqual(['edit']);
    expect(webRows({ ...ev, status: 'completed' }, 0)).toEqual([]);
  });
  it('offers nothing once a confirmed event is past its end, before it is marked completed', () => {
    const past = new Date(Date.now() - 3600e3).toISOString();
    expect(
      webRows({ ...ev, status: 'confirmed', endsAt: past, visibility: 'invite_link' }, 0),
    ).toEqual([]);
    expect(isLiveNow({ status: 'confirmed', endsAt: past })).toBe(false);
    expect(isLiveNow({ status: 'confirmed', endsAt: ev.endsAt })).toBe(true);
  });
  it('adds requests, invite link and repeats where the event has them', () => {
    expect(
      webRows({ ...ev, visibility: 'approval', seriesId: 's1' }, 2).map((r) => r.kind),
    ).toEqual(['edit', 'requests', 'series']);
    expect(webRows({ ...ev, visibility: 'invite_link' }, 0).map((r) => r.kind)).toEqual([
      'edit',
      'inviteLink',
    ]);
  });
  it('offers publish and delete for a draft', () => {
    expect(webRows({ ...ev, status: 'draft' }, 0).map((r) => r.kind)).toEqual([
      'publish',
      'edit',
      'deleteDraft',
    ]);
  });
  it('opens the web page only when it is plain https', () => {
    expect(webRowUrl('edit', 'https://outpost.example/', 'pottery-night')).toBe(
      'https://outpost.example/e/pottery-night/edit',
    );
    expect(webRowUrl('requests', 'https://outpost.example', 'pottery-night')).toBe(
      'https://outpost.example/e/pottery-night/manage',
    );
    expect(webRowUrl('edit', 'http://localhost:3000', 'pottery-night')).toBeNull();
  });
});

describe('error codes from a link', () => {
  it('accepts only API-shaped codes', () => {
    expect(safeErrorCode('payout_account_required')).toBe('payout_account_required');
    expect(safeErrorCode('x y')).toBeNull();
    expect(safeErrorCode(undefined)).toBeNull();
  });
});

describe('eventGone', () => {
  it('is true only for a 404', () => {
    expect(eventGone({ status: 404 })).toBe(true);
    expect(eventGone({ status: 500 })).toBe(false);
    expect(eventGone(new Error('offline'))).toBe(false);
    expect(eventGone(null)).toBe(false);
  });
});
