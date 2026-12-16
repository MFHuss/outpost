// What a release build refuses to start with (mobile review MOB-5, ticket SOC-APP-22).
// Mirrors the web's env checks (WEB-5, WEB-7): no local sign-in and no plain http
// outside development. Pure, so it runs under Vitest; config.ts feeds it the
// EXPO_PUBLIC_* values as they were compiled in, before any localhost rewriting.

export type ReleaseConfigProblem =
  | 'local_auth'
  | 'cognito_unset'
  | 'insecure_cognito_domain'
  | 'insecure_api_url'
  | 'insecure_web_url';

export interface BuildSettings {
  /** React Native's `__DEV__`: a development build or Expo Go. */
  isDev: boolean;
  authMode: string | undefined;
  apiUrl: string | undefined;
  webUrl: string | undefined;
  cognitoDomain: string | undefined;
  cognitoClientId: string | undefined;
}

/** `https://host[:port][/path]` and nothing else: no credentials, no spaces. */
const HTTPS_URL = /^https:\/\/[^/?#@\s:]+(:\d+)?(\/[^\s]*)?$/i;

export function isHttpsUrl(value: string | undefined): boolean {
  return HTTPS_URL.test(value?.trim() ?? '');
}

/**
 * The first reason this build must not run, or null. Development builds may use
 * local mode and http, as the web does on localhost. A release build must use
 * Cognito and https everywhere; the defaults (`local`, `http://localhost:*`) are
 * development values, so an unset variable is refused rather than filled in.
 */
export function releaseConfigProblem(s: BuildSettings): ReleaseConfigProblem | null {
  if (s.isDev) return null;
  if (s.authMode?.trim() !== 'cognito') return 'local_auth';
  if (!s.cognitoDomain?.trim() || !s.cognitoClientId?.trim()) return 'cognito_unset';
  // cognito.ts adds https:// to a bare host, so only an explicit other scheme is wrong.
  const domain = s.cognitoDomain.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(domain) ? domain : `https://${domain}`;
  if (!isHttpsUrl(withScheme)) return 'insecure_cognito_domain';
  if (!isHttpsUrl(s.apiUrl)) return 'insecure_api_url';
  if (!isHttpsUrl(s.webUrl)) return 'insecure_web_url';
  return null;
}
