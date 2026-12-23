import { describe, expect, it } from 'vitest';
import { oneFullStop, t, tDynamic } from '@outpost/i18n';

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

describe('the "happens if" line', () => {
  it('says "1 person is in", and still reads without a count (the mobile app passes none)', () => {
    const line = (min: number) =>
      t('pay.happensIf', { count: min, min, when: 'Dec 15, 6:30 p.m.' });
    expect(line(1)).toBe('Happens if 1 person is in by Dec 15, 6:30 p.m.');
    expect(line(4)).toBe('Happens if 4 are in by Dec 15, 6:30 p.m.');
    expect(t('pay.happensIf', { min: 4, when: 'Dec 15' })).toBe('Happens if 4 are in by Dec 15.');
  });
});

describe('the cancel impact line', () => {
  const impact = (refunded: number) =>
    t('pay.cancelImpact', { count: refunded, refunded, amount: '$13.20' });

  it('says "1 person", not "1 people"', () => {
    expect(impact(1)).toMatch(/^Refunds: 1 person, \$13\.20\. /);
    expect(impact(3)).toContain('3 people, $13.20 in all');
  });

  it('still reads without a count (the mobile app passes none)', () => {
    expect(t('pay.cancelImpact', { refunded: 2, amount: '$26.40', released: 1 })).toContain(
      '2 people',
    );
  });
});

describe('API refusals both apps show through errorKey', () => {
  // Retrying can't fix these, so "Something went wrong on our side" would be untrue.
  it.each(['crew_full', 'event_not_found', 'onboarding_required'])(
    '%s has its own line',
    (code) => {
      expect(tDynamic(`errors.api.${code}`)).not.toBe(t('errors.generic'));
    },
  );
});
