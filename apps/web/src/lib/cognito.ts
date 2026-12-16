// OAuth 2.0 authorization code flow with PKCE against the Cognito user pool's
// managed login (ADR 0016). Endpoint paths and the `nonce` parameter follow the
// Cognito docs; UNVERIFIED against a live pool until the AWS account exists.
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
  /** Ties the ID token we get back to this sign-in attempt. */
  const nonce = randomBytes(16).toString('base64url');
  return { verifier, challenge, state, nonce };
}

export function authorizeUrl(opts: {
  domain: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  challenge: string;
  provider?: IdentityProvider;
  /**
   * Ask for a new sign-in even when Cognito still has a session cookie, so the
   * new token's `auth_time` is now (ADR 0054). Cognito's support for OIDC
   * `prompt=login` on managed login is UNVERIFIED.
   */
  freshSignIn?: boolean;
}): string {
  const url = new URL('/oauth2/authorize', opts.domain);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    scope: 'openid email profile',
    state: opts.state,
    nonce: opts.nonce,
    code_challenge: opts.challenge,
    code_challenge_method: 'S256',
    ...(opts.provider && { identity_provider: opts.provider }),
    ...(opts.freshSignIn && { prompt: 'login' }),
  }).toString();
  return url.toString();
}

export class TokenEndpointError extends Error {
  constructor(readonly status: number) {
    super(`Token endpoint returned ${status}`);
  }
}

function formPost(url: URL, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
}

async function tokenRequest(domain: string, body: Record<string, string>): Promise<TokenSet> {
  const res = await formPost(new URL('/oauth2/token', domain), body);
  if (!res.ok) throw new TokenEndpointError(res.status);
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

/**
 * Ends a refresh token at Cognito, so a copy of it stops working. Best effort:
 * returns false instead of throwing, because signing out must still happen.
 */
export async function revokeRefreshToken(opts: {
  domain: string;
  clientId: string;
  refreshToken: string;
}): Promise<boolean> {
  try {
    const res = await formPost(new URL('/oauth2/revoke', opts.domain), {
      token: opts.refreshToken,
      client_id: opts.clientId,
    });
    if (!res.ok) console.warn(`Token revocation returned ${res.status}`);
    return res.ok;
  } catch {
    console.warn('Token revocation failed');
    return false;
  }
}

export function logoutUrl(opts: { domain: string; clientId: string; logoutUri: string }): string {
  const url = new URL('/logout', opts.domain);
  url.search = new URLSearchParams({
    client_id: opts.clientId,
    logout_uri: opts.logoutUri,
  }).toString();
  return url.toString();
}
