import { describe, expect, it } from 'vitest';
import { centsFrom } from './price.js';

describe('centsFrom', () => {
  it('reads dollars as typed', () => {
    expect(centsFrom('')).toBe(0);
    expect(centsFrom('15')).toBe(1500);
    expect(centsFrom('15.5')).toBe(1550);
    expect(centsFrom('$1,000.00')).toBe(100_000);
    expect(centsFrom('0.07')).toBe(7);
  });
  it('refuses what it cannot read', () => {
    expect(centsFrom('15.555')).toBeNaN();
    expect(centsFrom('ten')).toBeNaN();
    expect(centsFrom('-5')).toBeNaN();
    // The form says "that is not a price" for these, and "at least $1" only for 0.50.
    expect(centsFrom('15.')).toBeNaN();
    expect(centsFrom('0.50')).toBe(50);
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
});
