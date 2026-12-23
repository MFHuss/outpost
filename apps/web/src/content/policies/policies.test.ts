import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { POLICY_DOCUMENTS, POLICY_VERSIONS } from '@outpost/validation';
import { POLICY_TEXTS } from '.';

// Publishing is two lists that must say the same thing (ADR 0052): the API records the
// registry's checksum as "the text they were shown", so it has to be the text shown here.
describe.each(POLICY_DOCUMENTS)('%s', (document) => {
  it('has the same versions, in the same order, as the registry, with matching checksums', () => {
    const shown = POLICY_TEXTS[document].map(({ version, sections }) => ({
      version,
      sha256: createHash('sha256').update(JSON.stringify(sections)).digest('hex'),
    }));
    expect(shown).toEqual(
      POLICY_VERSIONS[document].map(({ version, sha256 }) => ({ version, sha256 })),
    );
  });

  it('has text in every section', () => {
    for (const { sections } of POLICY_TEXTS[document]) {
      expect(sections.length).toBeGreaterThan(0);
      for (const s of sections) expect(s.heading && s.paragraphs.every(Boolean)).toBeTruthy();
    }
  });
});
