import { describe, expect, it } from 'vitest';
import type { PolicyStatus } from '@outpost/validation';
import {
  askKey,
  fromAskKey,
  isPutOff,
  policiesToAsk,
  putOffValue,
  statementKey,
  staysOpen,
  versionHref,
} from './policy-ask';

const terms = (version: string, acceptedVersion: string | null = null): PolicyStatus => ({
  document: 'terms',
  version,
  summary: '',
  acceptedVersion,
});
const privacy: PolicyStatus = { ...terms('2027-01-15'), document: 'privacy_notice' };

describe('policiesToAsk', () => {
  it('asks about a version that is not the accepted one', () => {
    expect(policiesToAsk([terms('b', 'a'), privacy], () => true)).toHaveLength(2);
    expect(policiesToAsk([terms('b', 'b')], () => true)).toEqual([]);
    expect(policiesToAsk([], () => true)).toEqual([]);
  });

  it('never asks about a text this site cannot show', () => {
    expect(policiesToAsk([terms('b'), privacy], (p) => p.document === 'terms')).toEqual([
      terms('b'),
    ]);
  });
});

describe('"Not now"', () => {
  it('covers the versions it was said to, and no newer one', () => {
    const cookie = putOffValue([terms('a'), privacy]);
    expect(isPutOff(cookie, [terms('a'), privacy])).toBe(true);
    expect(isPutOff(cookie, [privacy])).toBe(true);
    expect(isPutOff(cookie, [terms('b'), privacy])).toBe(false);
    expect(isPutOff(undefined, [terms('a')])).toBe(false);
  });
});

it('says only what is being agreed to', () => {
  expect(statementKey([terms('a')])).toBe('policies.statementTerms');
  expect(statementKey([privacy])).toBe('policies.statementPrivacy');
  expect(statementKey([privacy, terms('a')])).toBe('policies.statementBoth');
});

it('reads back what the form sends', () => {
  expect(fromAskKey(askKey(privacy))).toEqual({
    document: 'privacy_notice',
    version: '2027-01-15',
  });
  expect(versionHref(privacy)).toBe('/help/privacy/2027-01-15');
});

it('leaves Settings open, and nothing that only looks like it', () => {
  for (const p of ['/you/settings', '/you/settings/your-data']) expect(staysOpen(p)).toBe(true);
  for (const p of ['/you', '/you/settings-x', '/home', '/e/you/settings'])
    expect(staysOpen(p)).toBe(false);
});
