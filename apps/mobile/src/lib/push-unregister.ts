// The decisions behind push registration and unregistration, free of native modules
// so they can be unit tested (mobile review MOB-3).

export type PushTokenResult = 'ok' | 'unavailable' | 'refused' | 'failed';

/** Maps the API's answer to the push token endpoints. */
export function pushTokenResult(status: number, method: 'POST' | 'DELETE'): PushTokenResult {
  if (status >= 200 && status < 300) return 'ok';
  // POST 404: the endpoint is not deployed. DELETE 404: the API never had the token, which is fine.
  if (status === 404) return method === 'POST' ? 'unavailable' : 'ok';
  // 401 or 403: the API takes no requests from this session (a suspended or removed
  // account). Trying again cannot help.
  if (status === 401 || status === 403) return 'refused';
  return 'failed';
}

/**
 * Whether to try the API again. Only a failure that might pass (network, 5xx) is
 * retried. A refusal (401 or 403, e.g. a suspended account) will not change.
 */
export function shouldRetryUnregister(result: PushTokenResult, attempt: number, max: number) {
  return result === 'failed' && attempt < max;
}

/**
 * True when the API now holds the token for this person. Only then is it stored as
 * registered: a refusal (403 while onboarding, a suspended account) must be tried again
 * later, not recorded as done.
 */
export function tokenRegistered(result: PushTokenResult): boolean {
  return result === 'ok';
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
