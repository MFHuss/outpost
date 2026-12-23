import { describe, expect, it } from 'vitest';
import { fieldHint, firstFormError, outOfView } from './form';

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

  it('follows the screen order when given, not the order the errors were collected in', () => {
    const errors = { priceCents: 'Price', startsAt: 'Pick a date', other: 'Other' };
    expect(firstFormError(errors, ['title', 'startsAt', 'priceCents'])).toBe('Pick a date');
    expect(firstFormError({ other: 'Other', priceCents: 'Price' }, ['priceCents'])).toBe('Price');
  });
});

describe('outOfView', () => {
  // The page between the header and the keyboard.
  const page = { y: 100, height: 300 };
  it('finds a field the keyboard or the header covers, even partly', () => {
    expect(outOfView({ y: 420, height: 48 }, page)).toBe(true);
    expect(outOfView({ y: 380, height: 48 }, page)).toBe(true);
    expect(outOfView({ y: 80, height: 48 }, page)).toBe(true);
  });
  it('leaves a field that is all in view where it is', () => {
    expect(outOfView({ y: 100, height: 48 }, page)).toBe(false);
    expect(outOfView({ y: 352, height: 48 }, page)).toBe(false);
  });
});
