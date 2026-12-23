import type { PolicyAcceptanceInput, PolicyDocument, PolicyStatus } from '@outpost/validation';
import type { MessageKey } from '@outpost/i18n';

/** The plain rules of asking someone to accept a policy (ADR 0052). No I/O, for server and client. */

export const POLICY_PAGES: Record<PolicyDocument, { href: string; title: MessageKey }> = {
  terms: { href: '/help/terms', title: 'legal.termsTitle' },
  privacy_notice: { href: '/help/privacy', title: 'legal.privacyTitle' },
};

/** The page of one version, which stays the same when a newer one is published. */
export const versionHref = (p: PolicyAcceptanceInput) =>
  `${POLICY_PAGES[p.document].href}/${encodeURIComponent(p.version)}`;

export const askKey = (p: PolicyAcceptanceInput) => `${p.document}:${p.version}`;

/** The form value back into a document and version. The API checks both. */
export function fromAskKey(key: string) {
  const at = key.indexOf(':');
  return { document: key.slice(0, at), version: key.slice(at + 1) };
}

/**
 * What to ask about: published, not accepted yet, and readable here. A version this site has
 * no text for is left out, so nobody is asked to accept something they can't open.
 */
export function policiesToAsk(
  statuses: readonly PolicyStatus[],
  canRead: (p: PolicyAcceptanceInput) => boolean,
): PolicyStatus[] {
  return statuses.filter((p) => p.acceptedVersion !== p.version && canRead(p));
}

/** The "Not now" cookie's value: the versions that were put off, so a newer one asks again. */
export const putOffValue = (asks: readonly PolicyAcceptanceInput[]) => asks.map(askKey).join(',');

export function isPutOff(cookie: string | undefined, asks: readonly PolicyAcceptanceInput[]) {
  const keys = new Set(cookie?.split(','));
  return asks.every((p) => keys.has(askKey(p)));
}

/** The sentence that says what "I agree" means for these documents. */
export function statementKey(asks: readonly PolicyAcceptanceInput[]): MessageKey {
  const terms = asks.some((p) => p.document === 'terms');
  const privacy = asks.some((p) => p.document === 'privacy_notice');
  if (terms && privacy) return 'policies.statementBoth';
  return terms ? 'policies.statementTerms' : 'policies.statementPrivacy';
}

/**
 * Settings stays open to someone who hasn't answered: it holds sign out, the copy of their
 * data and account deletion.
 */
export const staysOpen = (pathname: string) => /^\/you\/settings(\/|$)/.test(pathname);
