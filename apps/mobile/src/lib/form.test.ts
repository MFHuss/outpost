import { describe, expect, it } from 'vitest';
import { fieldHint, firstFormError } from './form';

describe('fieldHint', () => {
  it('reads the error instead of the help text while there is an error', () => {
    expect(fieldHint('Up to 60 letters', 'Too short')).toBe('Too short');
    expect(fieldHint('Up to 60 letters', undefined)).toBe('Up to 60 letters');
    expect(fieldHint('Up to 60 letters', '')).toBe('Up to 60 letters');
    expect(fieldHint(undefined, undefined)).toBeUndefined();
  });
});

describe('firstFormError', () => {
  it('gives the first error in field order, or null when there are none', () => {
    expect(firstFormError({ startsAt: 'Pick a date', title: 'Add a title' })).toBe('Pick a date');
    expect(firstFormError({ title: ' ', startsAt: 'Pick a date' })).toBe('Pick a date');
    expect(firstFormError({})).toBeNull();
  });
});
