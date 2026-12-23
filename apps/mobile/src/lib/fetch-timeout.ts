// A deadline for API requests. React Native's networking has no default timeout on
// Android (UNVERIFIED on a device), so a stalled link can leave a request pending until
// the app is killed. Built on AbortController and setTimeout rather than
// AbortSignal.timeout, which React Native's AbortSignal does not provide (UNVERIFIED for
// 0.86; the abort-controller polyfill it ships has no static timeout()).

/** For the API client's short JSON calls. Photos go straight to storage, without this limit. */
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

/** Nothing answered: no connection, or Outpost can't be reached. Not a fault on the server. */
export class UnreachableError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'UnreachableError';
  }
}

let reached = true;
/** Whether the latest finished request got an answer, for error cards that don't have the error. */
export const lastRequestReached = () => reached;
export const noteReached = (answered: boolean) => void (reached = answered);

/**
 * The answer with its body already read. Expo's fetch resolves when the headers arrive, and a
 * body that stalls after that would never end. Every answer here is short JSON.
 */
async function readWhole(response: Response): Promise<Response> {
  const body = await response.text();
  return new Response(body || null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** `ms` covers the whole answer, body included. */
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
        reached = false;
        controller.abort();
        reject(new RequestTimeoutError());
      }, ms);
      inner(input, { ...init, signal: controller.signal })
        .then(readWhole)
        .then(
          (response) => {
            reached = true;
            resolve(response);
          },
          (error: unknown) => {
            // The caller stopped it (or the deadline above did): says nothing about the connection.
            if (controller.signal.aborted) return reject(error);
            reached = false;
            reject(new UnreachableError(error));
          },
        )
        .finally(() => clearTimeout(timer));
    });
  };
}
