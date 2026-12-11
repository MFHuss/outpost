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

describe('RekognitionModerator', () => {
  it('refuses to read a large upload from S3 without a pinned version', async () => {
    const { RekognitionModerator } = await import('./moderation.js');
    const verdict = await new RekognitionModerator('ca-west-1').check({
      bytes: new Uint8Array(6 * 1024 * 1024),
      bucket: 'media',
      key: 'uploads/x',
    });
    expect(verdict.approved).toBe(false);
  });
});
