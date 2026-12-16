import { ConflictException } from '@nestjs/common';
import { assertExpected } from './commit.js';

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

  it('checks nothing for older clients that send neither field', () => {
    expect(refusal(() => assertExpected({}, spot))).toBeNull();
    expect(refusal(() => assertExpected({}, full))).toBeNull();
  });

  it('lets a join through when what was shown is still true', () => {
    expect(refusal(() => assertExpected({ expectedAmountCents: 1650 }, spot))).toBeNull();
    expect(refusal(() => assertExpected({ expectWaitlist: true }, full))).toBeNull();
    expect(
      refusal(() => assertExpected({ expectWaitlist: true, expectedAmountCents: 1650 }, full)),
    ).toBeNull();
    expect(refusal(() => assertExpected({ expectWaitlist: false }, spot))).toBeNull();
  });

  it('refuses the waitlist button once a spot is free, with what is true now', () => {
    expect(refusal(() => assertExpected({ expectWaitlist: true }, spot))).toEqual({
      code: 'join_changed',
      waitlist: false,
      amountCents: 1650,
    });
  });

  it('refuses an amount that is no longer the price', () => {
    expect(refusal(() => assertExpected({ expectedAmountCents: 1500 }, spot))).toEqual({
      code: 'join_changed',
      waitlist: false,
      amountCents: 1650,
    });
    expect(
      refusal(() => assertExpected({ expectWaitlist: true, expectedAmountCents: 1500 }, full)),
    ).toMatchObject({ code: 'join_changed', waitlist: true });
  });

  it('refuses a spot that has gone to the waitlist since it was shown', () => {
    expect(refusal(() => assertExpected({ expectedAmountCents: 1650 }, full))).toEqual({
      code: 'join_changed',
      waitlist: true,
      amountCents: 1650,
    });
    expect(refusal(() => assertExpected({ expectWaitlist: false }, full))).toMatchObject({
      waitlist: true,
    });
  });
});
