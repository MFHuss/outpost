import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { FetchError, JwksValidationError } from 'aws-jwt-verify/error';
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
   * When the person last actually signed in (the token's `auth_time`, Unix seconds),
   * not when this token was issued. Undefined when the token has no usable value;
   * staff checks treat that as too old (ADR 0054).
   */
  authTime?: number;
}

export interface TokenVerifier {
  verify(token: string): Promise<VerifiedIdentity>;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

/**
 * The token could not be checked because the sign-in provider's signing keys
 * could not be fetched (a network failure, a time-out, an error status or an
 * unreadable key set). That is an outage on our side, not a bad token, so the
 * guard answers 503 rather than 401 (D014). Every other failure stays a refusal.
 */
export class VerifierUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Signing keys unavailable', { cause });
    this.name = 'VerifierUnavailableError';
  }
}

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
    let payload;
    try {
      payload = await this.verifier.verify(token);
    } catch (error) {
      // Only these two mean the keys could not be had. An unknown key id
      // (KidNotFoundInJwksError) and the wait before fetching again
      // (WaitPeriodNotYetEndedJwkError) come from the token, so they stay refusals.
      if (error instanceof FetchError || error instanceof JwksValidationError) {
        throw new VerifierUnavailableError(error);
      }
      throw error;
    }
    if (typeof payload.email !== 'string' || payload.email_verified !== true) {
      throw new Error('Token has no verified email');
    }
    const username = payload['cognito:username'];
    return {
      sub: payload.sub,
      email: payload.email,
      username: typeof username === 'string' ? username : payload.sub,
      authTime: authTimeOf(payload.auth_time),
    };
  }
}

/** A positive whole number of seconds, or undefined. Anything else is not trusted. */
function authTimeOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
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
      authTime: authTimeOf(payload.auth_time),
    };
  }

  /** `authTime` is for tests that need an older sign-in; it defaults to now. */
  sign(
    identity: Pick<VerifiedIdentity, 'sub' | 'email'>,
    authTime = Math.floor(Date.now() / 1000),
  ): Promise<string> {
    return new SignJWT({ email: identity.email, token_use: 'id', auth_time: authTime })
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
