import { describe, expect, it } from 'vitest';
import {
  centsFrom,
  paymentsKnown,
  payoutsUrl,
  emptyDraft,
  feeCents,
  goNoGoHours,
  paymentsSetupFrom,
  pricePreview,
  startsAtIso,
  toEventInput,
  withPrice,
} from './create-event';

const VENUE = '3f1c2b9e-8d4a-4c6b-9e2f-1a2b3c4d5e6f';

describe('create event', () => {
  it('reads the picked day and time as Calgary time', () => {
    // 6:30 pm on 8 October is MDT (UTC-6).
    expect(startsAtIso({ year: 2026, month: 10, day: 8 }, { hour: 18, minute: 30 })).toBe(
      '2026-10-09T00:30:00.000Z',
    );
    // And so is December: Alberta stays on UTC-6 all year (ADR 0035).
    expect(startsAtIso({ year: 2026, month: 12, day: 8 }, { hour: 18, minute: 30 })).toBe(
      '2026-12-09T00:30:00.000Z',
    );
    expect(startsAtIso(null, { hour: 1, minute: 0 })).toBeUndefined();
  });

  it('builds a valid one-off event', () => {
    const result = toEventInput({
      ...emptyDraft(),
      title: 'Thursday pickup soccer',
      venueId: VENUE,
      day: { year: 2026, month: 10, day: 8 },
      time: { hour: 18, minute: 30 },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        repeat: 'none',
        locationReveal: 'public',
        minSpots: 2,
        maxSpots: 10,
        durationMinutes: 120,
      });
    }
  });

  it('sends the community when the host started from one, and none otherwise', () => {
    const base = {
      ...emptyDraft(),
      title: 'Saturday Nose Hill run',
      venueId: VENUE,
      day: { year: 2026, month: 10, day: 10 },
      time: { hour: 9, minute: 0 },
    };
    const community = '7d1f5c1e-2b6a-4c3e-9a51-0f3b2d4e6a77';
    const inCommunity = toEventInput({ ...base, communityId: community });
    expect(inCommunity.ok && inCommunity.value.communityId).toBe(community);
    const own = toEventInput(base);
    expect(own.ok && 'communityId' in own.value).toBe(false);
  });

  it('returns i18n keys for what is missing', () => {
    const result = toEventInput({ ...emptyDraft(), minSpots: '12', maxSpots: '4' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.title).toBe('errors.event.titleShort');
      expect(result.errors.venueId).toBe('errors.event.venueRequired');
      expect(result.errors.startsAt).toBeDefined();
    }
  });
});

describe('paid create', () => {
  const ready = {
    ...emptyDraft(),
    title: 'Thursday pottery night',
    venueId: VENUE,
    day: { year: 2026, month: 10, day: 8 },
    time: { hour: 18, minute: 30 },
  };
  const on = { serviceFeeBps: 500, payoutsReady: true };

  it('reads typed prices like the web form', () => {
    expect(centsFrom('')).toBe(0);
    expect(centsFrom('15')).toBe(1500);
    expect(centsFrom('$15.5')).toBe(1550);
    expect(centsFrom('1,000')).toBe(100_000);
    expect(centsFrom('abc')).toBeNaN();
    expect(centsFrom('1.234')).toBeNaN();
  });

  it('reads a comma as a decimal or thousands separator, never a guess', () => {
    expect(centsFrom('5,50')).toBe(550);
    expect(centsFrom('1,5')).toBe(150);
    expect(centsFrom('19,99')).toBe(1999);
    expect(centsFrom(' 5,50 ')).toBe(550);
    expect(centsFrom('1,000')).toBe(100_000);
    expect(centsFrom('1,000.50')).toBe(100_050);
    for (const bad of [
      '1.234,56',
      '1,00,0',
      '5,5,5',
      '5,',
      ',50',
      '1,5.5',

      '1e3',
      '+5',
      '-5',
      '5.123',
    ]) {
      expect(centsFrom(bad), bad).toBeNaN();
    }
  });

  it('round-trips every price from $1.00 to $1000.00', () => {
    for (let cents = 100; cents <= 100_000; cents++) {
      expect(centsFrom((cents / 100).toFixed(2))).toBe(cents);
    }
  });

  it('lets a free event go out when the payments config read fails, with no payment fields', () => {
    const base = { configPending: false, configError: true, enabled: false, accountPending: false };
    expect(paymentsKnown(base)).toBe(true);
    expect(paymentsKnown({ ...base, configPending: true, configError: false })).toBe(false);
    expect(
      paymentsKnown({ ...base, configError: false, enabled: true, accountPending: true }),
    ).toBe(false);
    const free = { ...ready, price: '' };
    const out = toEventInput(free, undefined);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.value).not.toHaveProperty('priceCents');
      expect(out.value).not.toHaveProperty('refundPolicy');
      expect(out.value).not.toHaveProperty('goNoGoHoursBefore');
    }
  });

  it('opens the payouts page only over https', () => {
    expect(payoutsUrl('https://outpost.example/')).toBe(
      'https://outpost.example/you/settings/payouts',
    );
    expect(payoutsUrl('http://outpost.example')).toBeNull();
    expect(payoutsUrl('javascript:alert(1)')).toBeNull();
  });

  it('rounds the fee the way the web preview does', () => {
    // 5% of $12.50 is 62.5 cents: Math.round goes up.
    expect(feeCents(1250, 500)).toBe(63);
    expect(pricePreview('12.50', 500)).toEqual({ paid: true, priceCents: 1250, allInCents: 1313 });
    expect(pricePreview('', 500).paid).toBe(false);
    expect(pricePreview('nope', 500)).toEqual({ paid: false, priceCents: 0, allInCents: 0 });
  });

  it('sends no payment fields when payments are off', () => {
    const r = toEventInput({ ...ready, price: '20' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.priceCents).toBeUndefined();
      expect(r.value.refundPolicy).toBeUndefined();
      expect(r.value.goNoGoHoursBefore).toBeUndefined();
    }
  });

  it('sends a price of 0 and the defaults for a free event when payments are on', () => {
    const r = toEventInput(ready, on);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({
        priceCents: 0,
        refundPolicy: 'full_until_48h',
        goNoGoHoursBefore: 48,
      });
    }
  });

  it('sends the host price, policy and decision time for a paid event', () => {
    const r = toEventInput(
      { ...ready, price: '$15.50', refundPolicy: 'half', goNoGoHours: '72' },
      on,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toMatchObject({
        priceCents: 1550,
        refundPolicy: 'half',
        goNoGoHoursBefore: 72,
        repeat: 'none',
      });
    }
  });

  it('falls back to 48 hours for an empty or unreadable decision time', () => {
    expect(goNoGoHours('')).toBe(48);
    expect(goNoGoHours('abc')).toBe(48);
    expect(goNoGoHours(' 24 ')).toBe(24);
  });

  it('returns i18n keys for price and decision time problems', () => {
    const cheap = toEventInput({ ...ready, price: '0.50' }, on);
    expect(cheap.ok).toBe(false);
    if (!cheap.ok) expect(cheap.errors.priceCents).toBe('errors.event.priceMin');
    const rich = toEventInput({ ...ready, price: '1000.01' }, on);
    expect(rich.ok).toBe(false);
    if (!rich.ok) expect(rich.errors.priceCents).toBe('errors.event.priceMax');
    const garbled = toEventInput({ ...ready, price: 'ten' }, on);
    expect(garbled.ok).toBe(false);
    if (!garbled.ok) expect(garbled.errors.priceCents).toBe('errors.event.priceUnreadable');
    const trailingDot = toEventInput({ ...ready, price: '15.' }, on);
    expect(trailingDot.ok).toBe(false);
    if (!trailingDot.ok) expect(trailingDot.errors.priceCents).toBe('errors.event.priceUnreadable');
  });

  it('holds the decision time to 2..336 hours like the web number field, even when hidden', () => {
    expect(goNoGoHours('1')).toBe(2);
    expect(goNoGoHours('0')).toBe(2);
    expect(goNoGoHours('999')).toBe(336);
    for (const hours of ['1', '999']) {
      // A price typed and then cleared leaves the field hidden: it must not block saving.
      expect(toEventInput({ ...ready, price: '', goNoGoHours: hours }, on).ok).toBe(true);
    }
    const r = toEventInput({ ...ready, price: '20', goNoGoHours: '1' }, on);
    expect(r.ok && r.value.goNoGoHoursBefore).toBe(2);
  });

  it('refuses approval for a paid event, and a typed price switches it to open', () => {
    const r = toEventInput({ ...ready, price: '20', visibility: 'approval' }, on);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.visibility).toBe('errors.event.paidNoApproval');
    expect(withPrice({ ...ready, visibility: 'approval' }, '20').visibility).toBe('open');
    expect(withPrice({ ...ready, visibility: 'approval' }, '').visibility).toBe('approval');
  });

  it('gates on the API: off, ready, and not ready', () => {
    const cfg = { enabled: true, serviceFeeBps: 500 };
    expect(paymentsSetupFrom({ ...cfg, enabled: false }, { status: 'active' })).toBeUndefined();
    expect(paymentsSetupFrom(undefined, undefined)).toBeUndefined();
    expect(paymentsSetupFrom(cfg, { status: 'active' })).toEqual(on);
    for (const account of [{ status: 'onboarding' }, { status: 'none' }, undefined]) {
      expect(paymentsSetupFrom(cfg, account)?.payoutsReady).toBe(false);
    }
  });
});
