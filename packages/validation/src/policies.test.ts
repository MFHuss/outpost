import { describe, expect, it } from 'vitest';
import { dateOfBirthSchema } from './onboarding.js';
import {
  acceptPoliciesSchema,
  currentPolicy,
  POLICY_VERSIONS,
  policyGate,
  type PolicyRegistry,
} from './policies.js';

const v1 = { version: '2027-01-15', sha256: 'a'.repeat(64), summary: '' };
const v2 = { version: '2027-06-01', sha256: 'b'.repeat(64), summary: 'Refunds section.' };

describe('policy registry', () => {
  it('publishes nothing yet, so nobody is asked (ADR 0052)', () => {
    expect(POLICY_VERSIONS).toEqual({ terms: [], privacy_notice: [] });
    expect(currentPolicy(POLICY_VERSIONS, 'terms')).toBeNull();
    expect(currentPolicy(POLICY_VERSIONS, 'privacy_notice')).toBeNull();
    expect(policyGate([])).toBe('none');
  });

  it('takes the newest version as current', () => {
    const registry: PolicyRegistry = { terms: [v1, v2], privacy_notice: [v1] };
    expect(currentPolicy(registry, 'terms')).toBe(v2);
    expect(currentPolicy(registry, 'privacy_notice')).toBe(v1);
  });

  it('asks while any current version is not the one agreed to', () => {
    const terms = { document: 'terms' as const, version: v2.version, summary: v2.summary };
    const notice = { document: 'privacy_notice' as const, version: v1.version, summary: '' };
    expect(policyGate([{ ...terms, acceptedVersion: v2.version }])).toBe('none');
    expect(policyGate([{ ...terms, acceptedVersion: v1.version }])).toBe('ask');
    expect(policyGate([{ ...terms, acceptedVersion: null }])).toBe('ask');
    expect(
      policyGate([
        { ...terms, acceptedVersion: v2.version },
        { ...notice, acceptedVersion: null },
      ]),
    ).toBe('ask');
  });

  it('accepts one or two documents, no more and no unknown ones', () => {
    const ok = { accept: [{ document: 'terms', version: v1.version }] };
    expect(acceptPoliciesSchema.safeParse(ok).success).toBe(true);
    expect(acceptPoliciesSchema.safeParse({ accept: [] }).success).toBe(false);
    expect(
      acceptPoliciesSchema.safeParse({ accept: [{ document: 'cookies', version: '1' }] }).success,
    ).toBe(false);
  });

  it('keeps acceptedPolicies optional on the date-of-birth step', () => {
    expect(dateOfBirthSchema.safeParse({ dateOfBirth: '1990-06-15' }).success).toBe(true);
    expect(
      dateOfBirthSchema.safeParse({
        dateOfBirth: '1990-06-15',
        acceptedPolicies: [{ document: 'privacy_notice', version: v1.version }],
      }).success,
    ).toBe(true);
  });
});
