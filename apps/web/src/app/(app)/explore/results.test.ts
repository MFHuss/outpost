import { describe, expect, it } from 'vitest';
import { resultsLine } from './results';

describe('resultsLine', () => {
  it('gives a total only when the first page holds everything', () => {
    expect(resultsLine(7, { more: false, later: false }).key).toBe('explore.results');
    expect(resultsLine(20, { more: true, later: false }).key).toBe('explore.resultsShowing');
  });

  it('never calls a later page the total or the first', () => {
    expect(resultsLine(20, { more: true, later: true }).key).toBe('explore.resultsMore');
    expect(resultsLine(3, { more: false, later: true }).key).toBe('explore.resultsMore');
  });
});
