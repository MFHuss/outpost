/**
 * Signed-in areas: the proxy keeps the token fresh here and sends people without
 * a session back to the welcome screen. /c/:slug stays public (community pages),
 * as do /explore and /help. Not /onboarding/not-yet: by then the account is gone.
 */
const SIGNED_IN = [
  /^\/onboarding(\/(age|profile|area|interests|private-interests))?\/?$/,
  /^\/(home|create|plans|notifications|you|u|admin)(\/.*)?$/,
  /^\/e\/[^/]+\/(manage|edit)\/?$/,
  /^\/c\/new\/?$/,
  /^\/c\/[^/]+\/(edit|members)\/?$/,
];

export function needsSession(pathname: string): boolean {
  return SIGNED_IN.some((pattern) => pattern.test(pathname));
}
