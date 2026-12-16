import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { Jwks } from 'aws-jwt-verify/jwk';
import { SignJWT, jwtVerify } from 'jose';
import type { Env } from '../config/env.js';

/** The identity facts the API takes from a verified token. */
export interface VerifiedIdentity {
  sub: string;
  email: string;
  /**
   * The Cognito username. For email sign-ups it equals `sub`; for Google or Apple
   * users it is the provider-prefixed name (e.g. `google_1234`). Admin API calls
   * such as AdminDeleteUser need it. UNVERIFIED against the Cognito docs for
   * federated users; check when Google sign-in is first wired up.
   */
  username: string;
  /**
   * When the person signed in: `auth_time`, which tokens refreshed from that
   * sign-in keep (UNVERIFIED against the Cognito docs), else `iat`. A token from
   * before an account was removed is refused (B009).
   */
  signedInAt?: Date;
}

const secondsToDate = (s: unknown) => (typeof s === 'number' ? new Date(s * 1000) : undefined);

export interface TokenVerifier {
  verify(token: string): Promise<VerifiedIdentity>;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

/**
 * Verifies Cognito ID tokens against the user pool's JWKS (ADR 0004).
 * ID tokens are used because they carry the verified email the first request
 * needs to create the users row; the audience check ties them to our app client.
 * Reviewed for the security review (API-9, OQ-8, 2026-12-11) and kept: see
 * ADR 0016. Access tokens, other app clients, other pools, expired tokens and
 * unverified emails are all refused (token-verifier.spec.ts).
 */
export class CognitoTokenVerifier implements TokenVerifier {
  private readonly verifier;

  /** `jwks` is for tests; in service the keys are fetched from the pool. */
  constructor(userPoolId: string, clientId: string, jwks?: Jwks) {
    this.verifier = CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: 'id' });
    if (jwks) this.verifier.cacheJwks(jwks);
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    const payload = await this.verifier.verify(token);
    if (typeof payload.email !== 'string' || payload.email_verified !== true) {
      throw new Error('Token has no verified email');
    }
    const username = payload['cognito:username'];
    return {
      sub: payload.sub,
      email: payload.email,
      username: typeof username === 'string' ? username : payload.sub,
      signedInAt: secondsToDate(payload.auth_time ?? payload.iat),
    };
  }
}

const LOCAL_ISSUER = 'outpost-local';

/** Local development only. `loadEnv` refuses this mode outside APP_ENV=local. */
export class LocalTokenVerifier implements TokenVerifier {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  async verify(token: string): Promise<VerifiedIdentity> {
    const { payload } = await jwtVerify(token, this.key, {
      issuer: LOCAL_ISSUER,
      audience: LOCAL_ISSUER,
      algorithms: ['HS256'],
    });
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
      throw new Error('Malformed local token');
    }
    return {
      sub: payload.sub,
      email: payload.email,
      username: payload.sub,
      signedInAt: secondsToDate(payload.iat),
    };
  }

  sign(identity: Pick<VerifiedIdentity, 'sub' | 'email'>): Promise<string> {
    return new SignJWT({ email: identity.email, token_use: 'id' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(identity.sub)
      .setIssuer(LOCAL_ISSUER)
      .setAudience(LOCAL_ISSUER)
      .setIssuedAt()
      .setExpirationTime('12h')
      .sign(this.key);
  }
}

export function createTokenVerifier(env: Env): TokenVerifier {
  if (env.AUTH_MODE === 'local') return new LocalTokenVerifier(env.LOCAL_AUTH_SECRET!);
  return new CognitoTokenVerifier(env.COGNITO_USER_POOL_ID!, env.COGNITO_CLIENT_ID!);
}
