import type { PolicyDocument } from '@outpost/validation';

/** The full text of one published version, as `/help/terms` and `/help/privacy` show it. */
export interface PolicyText {
  /** The same version as in POLICY_VERSIONS (packages/validation/src/policies.ts). */
  version: string;
  sections: { heading: string; paragraphs: string[] }[];
}

/**
 * The texts this site can show, oldest first (ADR 0052, "Publishing a version"). Each one is
 * its own file, `<document>/<version>.ts`, listed here and in POLICY_VERSIONS with its sha256;
 * policies.test.ts fails when the two lists or a checksum differ.
 *
 * Empty: nothing is published, the legal pages show their draft notice, and nobody is asked.
 */
export const POLICY_TEXTS: Readonly<Record<PolicyDocument, readonly PolicyText[]>> = {
  terms: [],
  privacy_notice: [],
};
