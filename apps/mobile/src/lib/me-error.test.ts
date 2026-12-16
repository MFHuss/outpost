import { describe, expect, it } from 'vitest';
import { meErrorScreen } from './me-error';

describe('meErrorScreen', () => {
  it('shows the suspended screen only for a suspended account', () => {
    expect(meErrorScreen('account_suspended')).toBe('suspended');
  });

  it('shows nothing for a deleted account, which is being signed out', () => {
    expect(meErrorScreen('account_deleted')).toBe('none');
  });

  it('offers a retry for network errors and other codes', () => {
    expect(meErrorScreen(undefined)).toBe('retry');
    expect(meErrorScreen('invalid_token')).toBe('retry');
    expect(meErrorScreen('internal_error')).toBe('retry');
  });

  it('keeps the loaded tabs when only a background refetch failed', () => {
    expect(meErrorScreen(undefined, true)).toBe('keep');
    expect(meErrorScreen('internal_error', true)).toBe('keep');
    // A suspension still takes over, loaded data or not.
    expect(meErrorScreen('account_suspended', true)).toBe('suspended');
  });
});
