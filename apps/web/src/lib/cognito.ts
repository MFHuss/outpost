// OAuth 2.0 authorization code flow with PKCE against the Cognito user pool's
// managed login (ADR 0016). Endpoint paths follow the Cognito docs; UNVERIFIED
// against a live pool until the AWS account exists.
import { createHash, randomBytes } from 'node:crypto';

export type IdentityProvider = 'Google' | 'SignInWithApple';

export interface TokenSet {
  id_token: string;
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

export function createPkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');
  return { verifier, challenge, state };
}

export function authorizeUrl(opts: {
  domain: string;
  clientId: string;
  redirectUri: string;
  state: string;
  challenge: string;
  provider?: IdentityProvider;
}): string {
  const url = new URL('/oauth2/authorize', opts.domain);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    scope: 'openid email profile',
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: 'S256',
    ...(opts.provider && { identity_provider: opts.provider }),
  }).toString();
  return url.toString();
}

async function tokenRequest(domain: string, body: Record<string, string>): Promise<TokenSet> {
  const res = await fetch(new URL('/oauth2/token', domain), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Token endpoint returned ${res.status}`);
  return (await res.json()) as TokenSet;
}

export function exchangeCode(opts: {
  domain: string;
  clientId: string;
  redirectUri: string;
  code: string;
  verifier: string;
}): Promise<TokenSet> {
  return tokenRequest(opts.domain, {
    grant_type: 'authorization_code',
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    code: opts.code,
    code_verifier: opts.verifier,
  });
}

export function refreshTokens(opts: {
  domain: string;
  clientId: string;
  refreshToken: string;
}): Promise<TokenSet> {
  return tokenRequest(opts.domain, {
    grant_type: 'refresh_token',
    client_id: opts.clientId,
    refresh_token: opts.refreshToken,
  });
}

export function logoutUrl(opts: { domain: string; clientId: string; logoutUri: string }): string {
  const url = new URL('/logout', opts.domain);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    logout_uri: opts.logoutUri,
  }).toString();
  return url.toString();
}
