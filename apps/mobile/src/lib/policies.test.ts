import { describe, expect, it } from 'vitest';
import {
  acceptBody,
  policiesKey,
  policyUrl,
  promptStep,
  statementKey,
  waitingPolicies,
  type PolicyAsk,
} from './policies';

const terms = (version: string, acceptedVersion: string | null = null): PolicyAsk => ({
  document: 'terms',
  version,
  summary: 'Shorter.',
  acceptedVersion,
});
const privacy: PolicyAsk = { ...terms('2027-01-15'), document: 'privacy_notice' };

describe('waitingPolicies', () => {
  it('is empty while nothing is published, and before the account has loaded', () => {
    expect(waitingPolicies({ policies: [] })).toEqual([]);
    expect(waitingPolicies(undefined)).toEqual([]);
    expect(policiesKey([])).toBe('');
  });

  it('holds the versions that are not the accepted ones', () => {
    expect(waitingPolicies({ policies: [terms('b', 'a'), privacy] })).toHaveLength(2);
    expect(waitingPolicies({ policies: [terms('b', 'b'), privacy] })).toEqual([privacy]);
  });
});

it('sends only the document and version that were on screen', () => {
  expect(acceptBody([terms('b', 'a')])).toEqual([{ document: 'terms', version: 'b' }]);
});

it('opens the page of that version on the web', () => {
  expect(policyUrl('https://outpost.example/', privacy)).toBe(
    'https://outpost.example/help/privacy/2027-01-15',
  );
});

it('says only what is being agreed to', () => {
  expect(statementKey([terms('a')])).toBe('policies.statementTerms');
  expect(statementKey([privacy])).toBe('policies.statementPrivacy');
  expect(statementKey([privacy, terms('a')])).toBe('policies.statementBoth');
});

describe('promptStep', () => {
  it('never asks while nothing waits', () => {
    expect(promptStep({ waiting: false, pathname: '/', settled: null }).ask).toBe(false);
  });

  it('asks over the first screen, a shared event link included', () => {
    expect(promptStep({ waiting: true, pathname: '/e/bow-river-swim', settled: null }).ask).toBe(
      true,
    );
  });

  it('leaves the screen that was already open alone, and asks at the next one', () => {
    const { settled } = promptStep({ waiting: false, pathname: '/create', settled: null });
    expect(promptStep({ waiting: true, pathname: '/create', settled })).toEqual({
      ask: false,
      settled: '/create',
    });
    expect(promptStep({ waiting: true, pathname: '/plans', settled }).ask).toBe(true);
  });

  it('keeps Settings, the data copy and sign-up open, and asks again afterwards', () => {
    for (const pathname of ['/settings', '/your-data', '/onboarding/age', '/agree']) {
      expect(promptStep({ waiting: true, pathname, settled: '/' })).toEqual({
        ask: false,
        settled: null,
      });
    }
    expect(promptStep({ waiting: true, pathname: '/', settled: null }).ask).toBe(true);
  });
});
