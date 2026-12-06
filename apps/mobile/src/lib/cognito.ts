// Cognito managed login endpoints (ADR 0016's flow, on a phone). Paths follow
// the Cognito docs; UNVERIFIED against a live user pool until the AWS account
// exists. Pure functions only; the flow itself is in auth.tsx.

export type IdentityProvider = 'Google' | 'SignInWithApple';

/** Registered on the app client as an allowed callback and sign-out URL. */
export const REDIRECT_URI = 'outpost://auth/callback';
export const SIGN_OUT_URI = 'outpost://auth/signed-out';
export const SCOPES = ['openid', 'email', 'profile'];

function base(domain: string): string {
  const d = domain.trim().replace(/\/+$/, '');
  return d.startsWith('https://') ? d : `https://${d}`;
}

/** The shape expo-auth-session calls a DiscoveryDocument. */
export function cognitoDiscovery(domain: string) {
  const b = base(domain);
  return {
    authorizationEndpoint: `${b}/oauth2/authorize`,
    tokenEndpoint: `${b}/oauth2/token`,
    revocationEndpoint: `${b}/oauth2/revoke`,
    endSessionEndpoint: `${b}/logout`,
  };
}

/** Clears the managed login's own browser session, so the next sign-in asks again. */
export function logoutUrl(domain: string, clientId: string, logoutUri = SIGN_OUT_URI): string {
  const q = `client_id=${encodeURIComponent(clientId)}&logout_uri=${encodeURIComponent(logoutUri)}`;
  return `${base(domain)}/logout?${q}`;
}
