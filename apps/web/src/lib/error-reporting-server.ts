import { createErrorReporter } from '@outpost/error-reporting/server';

const reporter = createErrorReporter({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
});

/** `route` is the route's pattern, never the address: an address can hold a secret link. */
export async function reportServerError(
  error: unknown,
  { route, routeType }: { route: string; routeType: string },
): Promise<void> {
  if (!reporter) return;
  reporter.report(error, { route, routeType });
  // A serverless function may be paused once it has answered, so wait for the report to leave.
  await reporter.flush();
}
