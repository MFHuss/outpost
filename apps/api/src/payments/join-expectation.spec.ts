import { BadRequestException, ConflictException } from '@nestjs/common';
import { assertExpected, assertExpectationComplete } from './commit.js';

function refusal(fn: () => void) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ConflictException);
    return (e as ConflictException).getResponse();
  }
  return null;
}

describe('assertExpected (a paid join checks what the screen showed)', () => {
  const spot = { waitlist: false, amountCents: 1650 };
  const full = { waitlist: true, amountCents: 1650 };
  const shownSpot = { expectWaitlist: false, expectedAmountCents: 1650 };
  const shownFull = { expectWaitlist: true, expectedAmountCents: 1650 };

  it('checks nothing for older clients that send neither field', () => {
    expect(refusal(() => assertExpected({}, spot))).toBeNull();
    expect(refusal(() => assertExpected({}, full))).toBeNull();
    expect(assertExpectationComplete({})).toBe(false);
  });

  it('refuses one field on its own, before anything is compared', () => {
    for (const half of [
      { expectWaitlist: false },
      { expectWaitlist: true },
      { expectedAmountCents: 1650 },
    ]) {
      expect(() => assertExpectationComplete(half)).toThrow(BadRequestException);
      try {
        assertExpected(half, spot);
      } catch (e) {
        expect(e).toBeInstanceOf(BadRequestException);
        expect((e as BadRequestException).getResponse()).toMatchObject({
          code: 'join_expectation_incomplete',
        });
      }
    }
  });

  it('lets a join through when what was shown is still true', () => {
    expect(refusal(() => assertExpected(shownSpot, spot))).toBeNull();
    expect(refusal(() => assertExpected(shownFull, full))).toBeNull();
  });

  it('refuses the waitlist button once a spot is free, with what is true now', () => {
    expect(refusal(() => assertExpected(shownFull, spot))).toEqual({
      code: 'join_changed',
      waitlist: false,
      amountCents: 1650,
    });
  });

  it('refuses an amount that is no longer the price', () => {
    expect(
      refusal(() => assertExpected({ ...shownSpot, expectedAmountCents: 1500 }, spot)),
    ).toEqual({ code: 'join_changed', waitlist: false, amountCents: 1650 });
    expect(
      refusal(() => assertExpected({ ...shownFull, expectedAmountCents: 1500 }, full)),
    ).toMatchObject({ code: 'join_changed', waitlist: true });
  });

  it('refuses a spot that has gone to the waitlist since it was shown', () => {
    expect(refusal(() => assertExpected(shownSpot, full))).toEqual({
      code: 'join_changed',
      waitlist: true,
      amountCents: 1650,
    });
  });
});
