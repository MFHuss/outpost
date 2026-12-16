// A deadline for API requests. React Native's networking has no default timeout on
// Android (UNVERIFIED on a device), so a stalled link can leave a request pending until
// the app is killed. Built on AbortController and setTimeout rather than
// AbortSignal.timeout, which React Native's AbortSignal does not provide (UNVERIFIED for
// 0.86; the abort-controller polyfill it ships has no static timeout()).

/** Every request through the API client is a short JSON call; the app has no uploads. */
export const REQUEST_TIMEOUT_MS = 20_000;

/**
 * The request got no answer in time. A request that changes something may still have
 * gone through on the server, so callers must not say it failed.
 */
export class RequestTimeoutError extends Error {
  constructor() {
    super('No answer from the API in time');
    this.name = 'RequestTimeoutError';
  }
}

export function withTimeout(
  inner: typeof globalThis.fetch,
  ms: number = REQUEST_TIMEOUT_MS,
): typeof globalThis.fetch {
  return (input, init) => {
    const controller = new AbortController();
    const outer = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (outer?.aborted) controller.abort();
    else outer?.addEventListener('abort', () => controller.abort(), { once: true });
    return new Promise<Response>((resolve, reject) => {
      // Rejects even if the underlying fetch ignores the abort.
      const timer = setTimeout(() => {
        controller.abort();
        reject(new RequestTimeoutError());
      }, ms);
      inner(input, { ...init, signal: controller.signal })
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    });
  };
}
