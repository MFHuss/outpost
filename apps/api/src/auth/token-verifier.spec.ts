import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import {
  FetchError,
  JwksValidationError,
  JwtInvalidSignatureError,
  KidNotFoundInJwksError,
  WaitPeriodNotYetEndedJwkError,
} from 'aws-jwt-verify/error';
import { CognitoTokenVerifier, VerifierUnavailableError } from './token-verifier.js';

// API-9 (security review 2026-12): the API keeps Cognito ID tokens as bearer
// tokens (ADR 0016). These tests pin what makes that safe: only ID tokens, only
// for our app client and pool, unexpired, with a verified email.
const POOL = 'ca-west-1_TestPool1';
const CLIENT = 'outpostwebclient';
const ISSUER = `https://cognito-idp.ca-west-1.amazonaws.com/${POOL}`;

describe('CognitoTokenVerifier', () => {
  let sign: (claims: JWTPayload, opts?: { exp?: string | number }) => Promise<string>;
  let verifier: CognitoTokenVerifier;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    verifier = new CognitoTokenVerifier(POOL, CLIENT, { keys: [jwk] } as never);
    sign = (claims, opts = {}) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(ISSUER)
        .setSubject('3f1c2d4e-0000-4000-8000-000000000001')
        .setIssuedAt()
        .setExpirationTime(opts.exp ?? '1h')
        .sign(privateKey);
  });

  const idClaims = {
    token_use: 'id',
    aud: CLIENT,
    email: 'maya@example.com',
    email_verified: true,
    'cognito:username': 'google_1234',
  };

  it('accepts an ID token for our app client', async () => {
    await expect(verifier.verify(await sign(idClaims))).resolves.toEqual({
      sub: '3f1c2d4e-0000-4000-8000-000000000001',
      email: 'maya@example.com',
      username: 'google_1234',
    });
  });

  it('passes on auth_time only when it is a whole number of seconds (ADR 0054)', async () => {
    const at = Math.floor(Date.now() / 1000) - 300;
    expect((await verifier.verify(await sign({ ...idClaims, auth_time: at }))).authTime).toBe(at);
    for (const bad of [`${at}`, at + 0.5, -1, null]) {
      const token = await sign({ ...idClaims, auth_time: bad });
      expect((await verifier.verify(token)).authTime).toBeUndefined();
    }
  });

  it('refuses an access token', async () => {
    const token = await sign({ token_use: 'access', client_id: CLIENT, scope: 'openid' });
    await expect(verifier.verify(token)).rejects.toThrow();
  });

  it('refuses an ID token for another app client', async () => {
    await expect(
      verifier.verify(await sign({ ...idClaims, aud: 'someoneelse' })),
    ).rejects.toThrow();
  });

  it('refuses an expired ID token', async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    await expect(verifier.verify(await sign(idClaims, { exp: past }))).rejects.toThrow();
  });

  it('refuses an ID token without a verified email', async () => {
    await expect(
      verifier.verify(await sign({ ...idClaims, email_verified: false })),
    ).rejects.toThrow();
  });

  it('says the keys were unavailable only when fetching them failed (D014)', async () => {
    const outage = new CognitoTokenVerifier(POOL, CLIENT);
    const inner = (outage as unknown as { verifier: { verify: (t: string) => Promise<never> } })
      .verifier;
    const failWith = (error: Error) => {
      inner.verify = () => Promise.reject(error);
      return outage.verify('token');
    };
    await expect(failWith(new FetchError(ISSUER, 'Response time-out'))).rejects.toBeInstanceOf(
      VerifierUnavailableError,
    );
    await expect(failWith(new JwksValidationError('not a key set'))).rejects.toBeInstanceOf(
      VerifierUnavailableError,
    );
    // An unknown key id, or the wait before fetching again, comes from the token:
    // still a refusal.
    for (const error of [
      new KidNotFoundInJwksError('no such kid'),
      new WaitPeriodNotYetEndedJwkError('wait'),
      new JwtInvalidSignatureError('bad signature'),
    ]) {
      await expect(failWith(error)).rejects.toBe(error);
    }
  });
});
