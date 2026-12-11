import { describe, expect, it } from 'vitest';
import { centsFrom } from './price';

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
  });
});
