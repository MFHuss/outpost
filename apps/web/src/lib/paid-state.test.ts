import { describe, expect, it } from 'vitest';
import { chosenCard, commitView, goNoGoNote, joinAmountCents, stillFull } from './paid-state';

const price = { allInCents: 1500 };
const open = { taken: 3, max: 8 };
const full = { taken: 8, max: 8 };

describe('chosenCard', () => {
  const cards = [{ id: 'a' }, { id: 'b', isDefault: true }];

  it('prefers the pick, then the last card used, then the default', () => {
    expect(chosenCard(cards, 'a', 'b')).toBe('a');
    expect(chosenCard(cards, undefined, 'a')).toBe('a');
    expect(chosenCard(cards)).toBe('b');
  });

  it('never returns a card that is no longer in the list', () => {
    expect(chosenCard(cards, 'gone', 'also-gone')).toBe('b');
    expect(chosenCard([{ id: 'a' }], undefined, 'gone')).toBe('a');
    expect(chosenCard([], 'gone', 'gone')).toBeUndefined();
  });
});

describe('commitView', () => {
  const mine = { status: 'none' as const, joinPriceCents: 1500 };

  it('says "charged now" only for a confirmed event', () => {
    expect(commitView({ eventStatus: 'confirmed', mine, price, spots: open }).chargesNow).toBe(
      true,
    );
    expect(commitView({ eventStatus: 'open', mine, price, spots: open }).chargesNow).toBe(false);
  });

  it('shows the amount joining charges, with the fee kept on a rejoin', () => {
    const v = commitView({
      eventStatus: 'open',
      mine: { status: 'cancelled', joinPriceCents: 1300 },
      price,
      spots: open,
    });
    expect(v).toMatchObject({ amountCents: 1300, feePaid: true });
    expect(joinAmountCents({ status: 'going', amountCents: 1500, joinPriceCents: 1300 })).toBe(
      1500,
    );
  });

  it('a full event waitlists instead of charging; an open one commits', () => {
    expect(commitView({ eventStatus: 'confirmed', mine, price, spots: full }).waitlist).toBe(true);
    expect(commitView({ eventStatus: 'confirmed', mine, price, spots: open }).waitlist).toBe(false);
  });
});

describe('stillFull', () => {
  it('lets the waitlist tap go on only while the event is still full', () => {
    expect(stillFull(full)).toBe(true);
    expect(stillFull({ taken: 7, max: 8 })).toBe(false);
    // Nothing came back: the first read was full, so nothing says a spot opened.
    expect(stillFull(undefined)).toBe(true);
  });
});

describe('goNoGoNote', () => {
  const when = '2026-12-15T01:30:00Z';
  it('keeps the decision time while the event is open, and only then', () => {
    expect(goNoGoNote('open', { goNoGoAt: when }, 4)).toEqual({ min: 4, when });
    expect(goNoGoNote('confirmed', { goNoGoAt: when }, 4)).toBeNull();
    expect(goNoGoNote('cancelled_by_host', { goNoGoAt: when }, 4)).toBeNull();
    expect(goNoGoNote('open', { goNoGoAt: null }, 4)).toBeNull();
  });
});
