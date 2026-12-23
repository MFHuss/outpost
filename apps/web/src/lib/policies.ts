import 'server-only';
import { cookies } from 'next/headers';
import { z } from 'zod';
import type { PolicyAcceptanceInput, PolicyDocument, PolicyStatus } from '@outpost/validation';
import { POLICY_TEXTS, type PolicyText } from '@/content/policies';
import { hasSession, serverApi } from './api';
import { env } from './env';
import { isPutOff, policiesToAsk } from './policy-ask';
import { cookieNames } from './session';

const testTexts = z.array(
  z.object({
    version: z.string(),
    sections: z.array(z.object({ heading: z.string(), paragraphs: z.array(z.string()) })),
  }),
);

/** The published texts. The browser suite brings its own (LOCAL_POLICY_TEXTS, local mode only). */
function texts(): Readonly<Record<PolicyDocument, readonly PolicyText[]>> {
  const { LOCAL_POLICY_TEXTS } = env();
  if (!LOCAL_POLICY_TEXTS) return POLICY_TEXTS;
  return z
    .object({ terms: testTexts, privacy_notice: testTexts })
    .parse(JSON.parse(LOCAL_POLICY_TEXTS));
}

/** One version's text, or the newest without a version. */
export function policyText(document: PolicyDocument, version?: string): PolicyText | undefined {
  const all = texts()[document];
  return version === undefined ? all.at(-1) : all.find((p) => p.version === version);
}

const canRead = (p: PolicyAcceptanceInput) => !!policyText(p.document, p.version);

/** False today: then no page asks the API about policies at all. */
export function anythingPublished(): boolean {
  return Object.values(texts()).some((list) => list.length > 0);
}

/**
 * What the signed-in person has still to accept, for the signed-in pages; null while nothing
 * is published. A failed read (the API is down, or the account is suspended, removed or not
 * finished signing up) asks nothing, so it never keeps anyone out, and records nothing either.
 */
export async function policyAsks(): Promise<PolicyStatus[] | null> {
  if (!anythingPublished() || !(await hasSession())) return null;
  const overview = await policyOverview();
  const asks = policiesToAsk(overview?.current ?? [], canRead);
  const later = (await cookies()).get(cookieNames(env().APP_URL).policyLater)?.value;
  return isPutOff(later, asks) ? [] : asks;
}

/** The same, during sign-up: `GET /v1/me` answers before the date of birth is given. */
export async function signUpAsks(): Promise<PolicyStatus[]> {
  if (!anythingPublished()) return [];
  try {
    const { data } = await (await serverApi()).GET('/v1/me');
    return policiesToAsk(data?.policies ?? [], canRead);
  } catch {
    // The API refuses the date of birth without them, and the form then asks (policy_changed).
    return [];
  }
}

/** For Settings: what was accepted when, and what still waits, "Not now" or not. */
export async function policyRecord() {
  if (!anythingPublished()) return null;
  const overview = await policyOverview();
  if (!overview) return null;
  return { history: overview.history, asks: policiesToAsk(overview.current, canRead) };
}

async function policyOverview() {
  try {
    return (await (await serverApi()).GET('/v1/me/policies')).data;
  } catch {
    return undefined;
  }
}
