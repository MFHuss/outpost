import { describe, expect, it } from 'vitest';
import { preselectedCommunity } from './preselect';

const hosting = [{ id: 'bow-river' }, { id: 'inglewood-walkers' }];

describe('preselectedCommunity', () => {
  it('selects a community the viewer hosts', () => {
    expect(preselectedCommunity('bow-river', hosting)).toBe('bow-river');
  });
  it('ignores one the viewer does not host', () => {
    expect(preselectedCommunity('someone-elses', hosting)).toBe('');
  });
  it('defaults to just me', () => {
    expect(preselectedCommunity(undefined, hosting)).toBe('');
    expect(preselectedCommunity('', hosting)).toBe('');
  });
});
