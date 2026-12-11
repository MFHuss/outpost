import { allInPriceCents, serviceFeeCents } from './pricing.js';

describe('pricing', () => {
  it('adds the fee on top, rounded to the cent', () => {
    expect(serviceFeeCents(2000, 1000)).toBe(200);
    expect(allInPriceCents(2000, 1000)).toBe(2200);
    expect(serviceFeeCents(1999, 750)).toBe(150);
    expect(allInPriceCents(1500, 0)).toBe(1500);
  });
});
