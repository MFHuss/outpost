/**
 * Whether the API refused the session's token, so the person should sign in
 * again. That is a 401, or a 429 with the code `invalid_token`: the API
 * answers 429 instead of 401 once one address has sent more than 30 refused
 * tokens in a minute (SOC-APP-25). This server calls the API from a few
 * shared addresses, so anyone can push that count over on purpose; treating
 * that 429 like a 401 means nobody sees an error page because of it. Any
 * other 429 is a real rate limit on a valid session and is not a sign-in
 * problem.
 */
export function sessionRefused(status: number, error: unknown): boolean {
  if (status === 401) return true;
  return status === 429 && (error as { code?: string } | undefined)?.code === 'invalid_token';
}
