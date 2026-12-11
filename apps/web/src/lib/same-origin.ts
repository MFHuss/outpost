/**
 * CSRF check for route handlers that change something (server actions get Next's
 * own check). Browsers send Origin on every POST; Sec-Fetch-Site covers the
 * case where it is missing. A request with neither is refused.
 */
export function isSameOrigin(headers: Headers, appUrl: string): boolean {
  const origin = headers.get('origin');
  if (origin) return origin === new URL(appUrl).origin;
  return headers.get('sec-fetch-site') === 'same-origin';
}
