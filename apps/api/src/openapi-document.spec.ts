import { servesApiDocs } from './openapi-document.js';

describe('servesApiDocs (API-15)', () => {
  it('serves Swagger UI only on a developer machine', () => {
    expect(servesApiDocs('local')).toBe(true);
    for (const env of ['dev', 'staging', 'prod'] as const) expect(servesApiDocs(env)).toBe(false);
  });
});
