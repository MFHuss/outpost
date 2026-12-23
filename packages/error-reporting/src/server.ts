import { createStackParser, createTransport } from '@sentry/core';
import { nodeStackLineParser, ServerRuntimeClient } from '@sentry/core/server';
import { isExpected, limiter, QUIET_OPTIONS, reportingOrigin, safeEvent } from './index.js';

export interface ErrorReporter {
  /** Queues a report. Never throws, and does nothing for an expected error. */
  report(error: unknown, tags?: Record<string, string>): void;
  /** Waits for queued reports, at most `ms`. */
  flush(ms?: number): Promise<void>;
}

/**
 * Error reports from a Node process (ADR 0065), or undefined while no DSN is set. Sentry's plain
 * server client, not `@sentry/node` or `@sentry/nextjs`: those patch modules, add request data and
 * set up their own OpenTelemetry, which the API already has.
 */
export function createErrorReporter(options: {
  dsn: string | undefined;
  environment: string | undefined;
}): ErrorReporter | undefined {
  const dsn = options.dsn?.trim();
  if (!reportingOrigin(dsn)) return undefined;
  const allowed = limiter(30, 60_000);
  const client = new ServerRuntimeClient({
    ...QUIET_OPTIONS,
    dsn,
    environment: options.environment || 'unnamed',
    platform: 'node',
    stackParser: createStackParser(nodeStackLineParser()),
    transport: (transport) =>
      createTransport(transport, async ({ body }) => {
        const response = await fetch(transport.url, {
          method: 'POST',
          body: body as string,
          cache: 'no-store',
          signal: AbortSignal.timeout(5_000),
        });
        return {
          statusCode: response.status,
          headers: {
            'x-sentry-rate-limits': response.headers.get('x-sentry-rate-limits'),
            'retry-after': response.headers.get('retry-after'),
          },
        };
      }),
    beforeSend: (event, hint) => {
      const safe = safeEvent(event, hint);
      return safe && allowed() ? safe : null;
    },
  });
  client.init();
  return {
    report(error, tags) {
      if (isExpected(error)) return;
      client.captureException(error, { originalException: error, captureContext: { tags } });
    },
    async flush(ms = 2_000) {
      await client.flush(ms);
    },
  };
}
