import { describe, expect, it } from 'vitest';
import { legalLinks } from './legal-links';

describe('legalLinks', () => {
  it('points at the web pages for the terms, privacy notice and refund policy', () => {
    expect(legalLinks('https://outpost.example/').map((l) => l.url)).toEqual([
      'https://outpost.example/help/terms',
      'https://outpost.example/help/privacy',
      'https://outpost.example/help/refunds',
    ]);
  });
});
