/**
 * Error reports from the browser (ADR 0065). Off, with nothing loaded and nothing sent, unless
 * NEXT_PUBLIC_SENTRY_DSN is set at build time. The SDK is a separate file fetched after the
 * page has started, so a page's own script stays the size it was. What a report may hold is
 * decided in `@outpost/error-reporting`, not here.
 */
const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN?.trim();

type Send = (error: unknown, handled: boolean) => void;
let send: Send | undefined;
/** Errors from before the SDK arrived. Kept short: the first ones say the most. */
const waiting: Parameters<Send>[] = [];

/** `handled`: caught by an error page, as opposed to one nothing caught. */
export function reportError(error: unknown, handled = true): void {
  if (!DSN || !(error instanceof Error)) return;
  // A digest means the server threw it and has reported it already.
  if ('digest' in error && error.digest) return;
  if (send) send(error, handled);
  else if (waiting.length < 5) waiting.push([error, handled]);
}

/** Called once, before the page becomes interactive (instrumentation-client.ts). */
export function startErrorReporting(): void {
  if (!DSN) return;
  window.addEventListener('error', (event) => reportError(event.error, false));
  window.addEventListener('unhandledrejection', (event) => reportError(event.reason, false));
  import('./error-reporting-sdk').then(
    ({ createSender }) => {
      send = createSender(DSN);
      for (const report of waiting.splice(0)) send?.(...report);
    },
    // Blocked or offline: the page works the same without it.
    () => undefined,
  );
}
