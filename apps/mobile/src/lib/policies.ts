// Accepting the terms and the privacy notice (ADR 0052). `GET /v1/me` lists the published
// versions, none today, so nobody is asked anything until the owner publishes one. The rules
// match apps/web/src/lib/policy-ask.ts. Pure, so it can be tested without native modules.
import type { Schemas } from '@outpost/api-client';
import type { MessageKey } from '@outpost/i18n';

type Me = Schemas['MeDto'];
export type PolicyAsk = Me['policies'][number];
type Named = Pick<PolicyAsk, 'document' | 'version'>;

const PAGES: Record<PolicyAsk['document'], { path: string; title: MessageKey }> = {
  terms: { path: '/help/terms', title: 'legal.termsTitle' },
  privacy_notice: { path: '/help/privacy', title: 'legal.privacyTitle' },
};

export const policyTitle = (p: Named) => PAGES[p.document].title;

/** The web page with the full text of this version, which stays the same when a newer one is out. */
export const policyUrl = (webUrl: string, p: Named) =>
  `${webUrl.replace(/\/+$/, '')}${PAGES[p.document].path}/${encodeURIComponent(p.version)}`;

/** Published versions this person has not accepted. */
export const waitingPolicies = (me: Pick<Me, 'policies'> | undefined): PolicyAsk[] =>
  (me?.policies ?? []).filter((p) => p.acceptedVersion !== p.version);

/** One string for a set of versions, or '' for none, so a newer version is a different key. */
export const policiesKey = (asks: readonly Named[]) =>
  asks.map((p) => `${p.document}:${p.version}`).join(',');

export const acceptBody = (asks: readonly Named[]) =>
  asks.map(({ document, version }) => ({ document, version }));

/** The sentence that says what agreeing means for these documents. */
export function statementKey(asks: readonly Named[]): MessageKey {
  const terms = asks.some((p) => p.document === 'terms');
  const privacy = asks.some((p) => p.document === 'privacy_notice');
  if (terms && privacy) return 'policies.statementBoth';
  return terms ? 'policies.statementTerms' : 'policies.statementPrivacy';
}

/**
 * Screens that never bring up the question: the question itself, sign-up (its age step asks),
 * and Settings with the copy of your data, which stay open to someone who hasn't answered.
 */
const NEVER_ASKS = /^\/(agree|onboarding|settings|your-data|not-yet|auth)(\/|$)/;

/**
 * Whether to open the question over the screen at `pathname`. `settled` is the screen that was
 * already open when there was nothing to answer: it is left alone (someone may be filling in a
 * form), and a version published meanwhile is asked about at the next screen.
 */
export function promptStep({
  waiting,
  pathname,
  settled,
}: {
  waiting: boolean;
  pathname: string;
  settled: string | null;
}): { ask: boolean; settled: string | null } {
  if (!waiting) return { ask: false, settled: pathname };
  if (NEVER_ASKS.test(pathname)) return { ask: false, settled: null };
  return pathname === settled ? { ask: false, settled } : { ask: true, settled: null };
}
