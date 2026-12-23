import { describe, expect, it } from 'vitest';
import { reasonsFor } from './report-reasons';

describe('reasonsFor', () => {
  it.each(['user', 'community', 'announcement'] as const)(
    'never offers photo consent for a %s, which the API refuses',
    (target) => expect(reasonsFor(target)).not.toContain('photo_consent'),
  );

  it.each(['event', 'recap'] as const)('offers photo consent first for an %s', (target) =>
    expect(reasonsFor(target)[0]).toBe('photo_consent'),
  );
});
