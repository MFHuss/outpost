import { BrowserClient, defaultStackParser, makeFetchTransport } from '@sentry/browser';
import {
  isOurs,
  limiter,
  QUIET_OPTIONS,
  reportingOrigin,
  safeEvent,
} from '@outpost/error-reporting';

/**
 * Sentry's browser client with none of its integrations: no breadcrumbs, page addresses,
 * sessions, tracing or replay. Loaded only by error-reporting.ts.
 */
export function createSender(dsn: string) {
  if (!reportingOrigin(dsn)) return undefined;
  // For the life of the page. A render loop would otherwise send without end.
  const allowed = limiter(10);
  const client = new BrowserClient({
    ...QUIET_OPTIONS,
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT?.trim() || 'unnamed',
    stackParser: defaultStackParser,
    transport: makeFetchTransport,
    // Not even our own address as the referrer: the CSP host is another company's.
    transportOptions: { fetchOptions: { referrerPolicy: 'no-referrer', credentials: 'omit' } },
    beforeSend: (event, hint) => {
      const safe = safeEvent(event, hint);
      return safe && isOurs(safe) && allowed() ? safe : null;
    },
  });
  client.init();
  return (error: unknown, handled: boolean): void => {
    client.captureException(error, {
      originalException: error,
      mechanism: { type: 'generic', handled },
    });
  };
}
