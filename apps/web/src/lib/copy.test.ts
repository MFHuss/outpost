import { describe, expect, it } from 'vitest';
import { oneFullStop, t } from '@outpost/i18n';

describe('a sentence that ends on a time', () => {
  it('has one full stop, not "p.m.."', () => {
    expect(t('pay.happensIf', { min: 4, when: 'Dec 15, 6:30 p.m.' })).toBe(
      'Happens if 4 are in by Dec 15, 6:30 p.m.',
    );
    expect(t('pay.offerTitle', { time: 'Dec 12, 1:01 a.m.' })).toBe(
      "A spot opened. It's yours until Dec 12, 1:01 a.m.",
    );
    expect(t('pay.holdFailed', { deadline: 'Dec 12, 1:01 a.m.' })).toContain(
      'Update it by Dec 12, 1:01 a.m. to keep',
    );
  });

  it('leaves other full stops and ellipses alone', () => {
    expect(oneFullStop('Doors at 6:30 p.m. Bring a friend.')).toBe(
      'Doors at 6:30 p.m. Bring a friend.',
    );
    expect(oneFullStop('Until 6:30 p.m...')).toBe('Until 6:30 p.m...');
    expect(oneFullStop('Until 6:30 p.m..')).toBe('Until 6:30 p.m.');
  });
});
