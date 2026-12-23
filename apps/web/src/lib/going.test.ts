import { t } from '@outpost/i18n';
import { describe, expect, it } from 'vitest';
import { goingRest } from './going';

const named = (n: number) => Array.from({ length: n }, () => ({}));

describe('goingRest (G019)', () => {
  it('counts everyone the list does not name, whatever the reason', () => {
    expect(goingRest({ count: 45, named: named(30) })).toBe(15);
    expect(goingRest({ count: 12, named: named(9) })).toBe(3);
    expect(goingRest({ count: 9, named: named(9) })).toBe(0);
  });

  it('is said in words that are true of quiet and friends-only guests alike', () => {
    expect(t('event.goingMore', { count: 3 })).toBe('3 more going');
  });
});
