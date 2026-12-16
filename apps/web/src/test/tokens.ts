// Test tokens: an unsigned one for code that only reads `exp`, and a signed one
// shaped like a Cognito ID token for code that verifies.
import { createSign, generateKeyPairSync } from 'node:crypto';
import { idTokenVerifier } from '../lib/id-token';

const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const nowSeconds = () => Math.floor(Date.now() / 1000);

export function fakeJwt(expiresInSeconds: number, claims: Record<string, unknown> = {}): string {
  return `${part({ alg: 'none' })}.${part({ exp: nowSeconds() + expiresInSeconds, ...claims })}.sig`;
}

export const POOL_ID = 'ca-west-1_TestPool1';
export const CLIENT_ID = 'testclient';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;

/** Gives the verifier our public key, so it never goes to the network. */
export function trustTestKey() {
  idTokenVerifier(POOL_ID, CLIENT_ID).cacheJwks({
    keys: [
      { ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' } as never,
    ],
  });
}

export function signedIdToken(claims: Record<string, unknown>, opts: { forged?: boolean } = {}) {
  const body = `${part({ alg: 'RS256', kid: 'test' })}.${part({
    sub: 'user-1',
    iss: `https://cognito-idp.ca-west-1.amazonaws.com/${POOL_ID}`,
    aud: CLIENT_ID,
    token_use: 'id',
    iat: nowSeconds(),
    exp: nowSeconds() + 3600,
    ...claims,
  })}`;
  const signature = createSign('RSA-SHA256')
    .update(body)
    .sign(opts.forged ? otherKey : privateKey, 'base64url');
  return `${body}.${signature}`;
}
