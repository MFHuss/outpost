import { z } from 'zod';

/**
 * Published policy versions (ADR 0052). A version is published by adding its
 * text under apps/web/src/content/policies/<document>/<version>.ts and an entry
 * here, in that order (the ADR lists the steps). While both lists are empty,
 * nobody is asked to agree to anything and nothing is stored.
 */
export const POLICY_DOCUMENTS = ['terms', 'privacy_notice'] as const;
export type PolicyDocument = (typeof POLICY_DOCUMENTS)[number];

export interface PolicyVersion {
  /** The publication date, for example "2027-01-15". */
  version: string;
  /** sha256 (hex) of JSON.stringify(sections) of the published text. */
  sha256: string;
  /** What changed, in one or two plain sentences; '' for the first version. */
  summary: string;
}

export type PolicyRegistry = Readonly<Record<PolicyDocument, readonly PolicyVersion[]>>;

/** Oldest first. Empty means nothing is published and nobody is asked. */
export const POLICY_VERSIONS: PolicyRegistry = { terms: [], privacy_notice: [] };

/** The version people are asked to agree to now, or null if none is published. */
export function currentPolicy(registry: PolicyRegistry, doc: PolicyDocument): PolicyVersion | null {
  const versions = registry[doc];
  return versions.length ? versions[versions.length - 1]! : null;
}

/** One published document as `GET /v1/me` reports it. */
export interface PolicyStatus {
  document: PolicyDocument;
  version: string;
  summary: string;
  /** The newest version of this document the person agreed to, if any. */
  acceptedVersion: string | null;
}

/** 'ask' when any published document's current version is not the one agreed to. */
export function policyGate(policies: readonly PolicyStatus[]): 'none' | 'ask' {
  return policies.some((p) => p.acceptedVersion !== p.version) ? 'ask' : 'none';
}

export const policyAcceptanceSchema = z.object({
  document: z.enum(POLICY_DOCUMENTS),
  version: z.string().min(1).max(32),
});
export type PolicyAcceptanceInput = z.infer<typeof policyAcceptanceSchema>;

/** `POST /v1/me/policies`. */
export const acceptPoliciesSchema = z.object({
  accept: z.array(policyAcceptanceSchema).min(1).max(POLICY_DOCUMENTS.length),
});
export type AcceptPoliciesInput = z.infer<typeof acceptPoliciesSchema>;
