/**
 * Signed-in areas: the proxy sends people without a session back to the welcome
 * screen. (It keeps the token fresh everywhere a refresh token is present.) /c/:slug stays public (community pages),
 * as do /explore and /help. Not /onboarding/not-yet: by then the account is gone.
 */
const SIGNED_IN = [
  /^\/onboarding(\/(age|profile|area|interests|private-interests))?\/?$/,
  /^\/(home|create|plans|notifications|you|u|admin)(\/.*)?$/,
  /^\/suspended\/?$/,
  /^\/e\/[^/]+\/(manage|edit)\/?$/,
  /^\/c\/new\/?$/,
  /^\/c\/[^/]+\/(edit|members)\/?$/,
];

export function needsSession(pathname: string): boolean {
  return SIGNED_IN.some((pattern) => pattern.test(pathname));
}
