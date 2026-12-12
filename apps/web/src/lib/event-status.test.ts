import { describe, expect, it } from 'vitest';
import { isOverStatus } from './event-status';

describe('isOverStatus', () => {
  it('treats paid_out like completed', () => {
    expect(isOverStatus('completed')).toBe(true);
    expect(isOverStatus('paid_out')).toBe(true);
  });
  it('is false while the event can still happen', () => {
    for (const s of ['draft', 'published', 'cancelled_by_host']) {
      expect(isOverStatus(s)).toBe(false);
    }
  });
});
