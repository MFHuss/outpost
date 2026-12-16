import { describe, expect, it } from 'vitest';
import { createLogger, errorLabel, releaseLine } from './log';

// Mobile review MOB-11: release builds write a fixed message and a code, never the error.
describe('logger', () => {
  const secret = 'eyJhbGciOi.refresh-token.sam@example.com';

  it('drops the error object outside development', () => {
    const lines: unknown[][] = [];
    const log = createLogger(false, (...args) => void lines.push(args));
    log('Token refresh failed', new Error(secret));
    expect(lines).toEqual([['Token refresh failed (Error)']]);
    expect(JSON.stringify(lines)).not.toContain(secret);
  });

  it('keeps the whole error in development', () => {
    const lines: unknown[][] = [];
    const error = new Error(secret);
    createLogger(true, (...args) => void lines.push(args))('Token refresh failed', error);
    expect(lines).toEqual([['Token refresh failed', error]]);
  });

  it('labels errors by a short code or class name only', () => {
    expect(errorLabel(Object.assign(new Error(secret), { code: 'invalid_grant' }))).toBe(
      'invalid_grant',
    );
    expect(errorLabel(new TypeError(secret))).toBe('TypeError');
    expect(errorLabel({ code: secret })).toBe('object');
    expect(errorLabel(secret)).toBe('string');
    expect(errorLabel(undefined)).toBe('none');
    expect(releaseLine('Calendar form unavailable')).toBe('Calendar form unavailable');
  });
});
