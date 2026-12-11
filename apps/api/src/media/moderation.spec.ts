import { verdictFor } from './moderation.js';

// Security review WRK-8: moderation fails closed. A confident label it doesn't
// know blocks the photo; only listed everyday categories may pass.
describe('verdictFor', () => {
  it('blocks a confident label it does not know', () => {
    expect(verdictFor([{ name: 'Some New Category', confidence: 91 }]).approved).toBe(false);
  });

  it('blocks known harmful categories', () => {
    for (const name of ['Explicit Nudity', 'Violence', 'Hate Symbols', 'Visually Disturbing']) {
      expect(verdictFor([{ name, confidence: 85 }]).approved).toBe(false);
    }
  });

  it('lets everyday categories and low-confidence labels through', () => {
    expect(
      verdictFor([
        { name: 'Alcohol', confidence: 97 },
        { name: 'Swimwear or Underwear', confidence: 88 },
        { name: 'Violence', confidence: 62 },
      ]).approved,
    ).toBe(true);
    expect(verdictFor([]).approved).toBe(true);
  });
});
