import { describe, expect, it } from 'vitest';
import { parseDob } from './date-of-birth';

describe('parseDob', () => {
  it('pads month and day', () => {
    expect(parseDob({ year: '1990', month: '3', day: '7' })).toEqual({
      ok: true,
      value: '1990-03-07',
    });
  });

  it('rejects impossible or partial dates', () => {
    expect(parseDob({ year: '1990', month: '2', day: '30' }).ok).toBe(false);
    expect(parseDob({ year: '90', month: '1', day: '1' }).ok).toBe(false);
    expect(parseDob({ year: '1990', month: '', day: '1' })).toEqual({
      ok: false,
      error: 'errors.dateOfBirth.format',
    });
  });
});
