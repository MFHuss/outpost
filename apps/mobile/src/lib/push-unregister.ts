// The decision behind push unregistration at sign-out, free of native modules so it
// can be unit tested (mobile review MOB-3).
import type { PushTokenResult } from './api';

/**
 * Whether to try the API again. Only a failure that might pass (network, 5xx) is
 * retried. A refusal (401 or 403, e.g. a suspended account) will not change.
 */
export function shouldRetryUnregister(result: PushTokenResult, attempt: number, max: number) {
  return result === 'failed' && attempt < max;
}

/** True when the stored token can be forgotten: the API no longer holds it for this person. */
export function tokenRemoved(result: PushTokenResult): boolean {
  return result === 'ok';
}

/** Calls `send` until it succeeds, is refused, or the attempts run out. Never throws. */
export async function unregisterWithRetry(
  send: () => Promise<PushTokenResult>,
  options: { attempts: number; delayMs: number; sleep?: (ms: number) => Promise<void> },
): Promise<PushTokenResult> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let result: PushTokenResult = 'failed';
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    result = await send().catch((): PushTokenResult => 'failed');
    if (!shouldRetryUnregister(result, attempt, options.attempts)) break;
    await sleep(options.delayMs * attempt);
  }
  return result;
}
