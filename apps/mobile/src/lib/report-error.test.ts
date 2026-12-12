import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportRenderError } from './report-error';

describe('reportRenderError', () => {
  afterEach(() => vi.restoreAllMocks());

  it('writes a fixed label and the error class, never its message or stack', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const err = new TypeError('card 4242 4242 4242 4242 for Maya Chen');
    reportRenderError('Card field', err);
    expect(spy).toHaveBeenCalledTimes(1);
    const line = spy.mock.calls[0]!.join(' ');
    expect(line).toContain('Card field');
    expect(line).toContain('TypeError');
    expect(line).not.toContain('4242');
    expect(line).not.toContain('Maya');
  });
});
