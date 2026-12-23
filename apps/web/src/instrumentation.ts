import type { Instrumentation } from 'next';

/** Runs once when the server starts: bad settings stop it here, not on the first sign-in. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { parseEnv } = await import('./lib/env-schema');
  parseEnv(process.env);
  // Logged, not thrown: the host picks the Node patch release, and the pages
  // show Calgary times correctly even on old data (ADR 0035).
  const { tzDataProblem } = await import('@outpost/validation');
  const problem = tzDataProblem();
  if (problem) console.error(problem);
}

/**
 * An error a page, action or route handler threw. Next.js has already logged it. The request is
 * left alone on purpose: only the error and the route's pattern go on (ADR 0064).
 */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || !process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  const { reportServerError } = await import('./lib/error-reporting-server');
  await reportServerError(error, { route: context.routePath, routeType: context.routeType });
};
