import { describe, expect, it } from 'vitest';
import { goingRest } from './going';

const named = (n: number) => Array.from({ length: n }, () => ({}));

describe('goingRest (G019)', () => {
  it('calls the people a cut-short list leaves out "more", not quiet', () => {
    expect(goingRest({ count: 45, named: named(30), more: 15 })).toEqual({
      kind: 'more',
      count: 15,
    });
  });

  it('calls them quiet only when the list is not cut short', () => {
    expect(goingRest({ count: 12, named: named(9), more: 0 })).toEqual({ kind: 'quiet', count: 3 });
  });

  it('works with an API from before the field existed', () => {
    expect(goingRest({ count: 12, named: named(9) })).toEqual({ kind: 'quiet', count: 3 });
  });
});
