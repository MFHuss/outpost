// Made-up policy texts for policies.spec.ts, and "publishing" them on the test stack. The real
// registry (packages/validation/src/policies.ts) and the real texts are never touched.
import { control } from './api';

const text = (version: string, word: string) => ({
  version,
  sections: [
    { heading: `Test heading ${word}`, paragraphs: [`Made-up test text ${word}.`, 'Second line.'] },
  ],
});

/** Given to the web server as LOCAL_POLICY_TEXTS (playwright.config.ts). */
export const TEST_POLICY_TEXTS = {
  terms: [text('test-terms-1', 'one'), text('test-terms-2', 'two')],
  privacy_notice: [text('test-privacy-1', 'three')],
};

const version = (v: string, summary = '') => ({ version: v, sha256: 'a'.repeat(64), summary });

const TERMS_1 = version('test-terms-1');
export const TERMS_2 = version('test-terms-2', 'The test text says two instead of one.');
const PRIVACY = version('test-privacy-1');

/** What the API says is published now: nothing, the first versions, or newer terms too. */
export async function publish(what: 'nothing' | 'first' | 'newer terms') {
  await control(
    'publish-policies',
    {
      nothing: {},
      first: { terms: [TERMS_1], privacy_notice: [PRIVACY] },
      'newer terms': { terms: [TERMS_1, TERMS_2], privacy_notice: [PRIVACY] },
    }[what],
  );
}
