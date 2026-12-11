import { CognitoJwtVerifier } from 'aws-jwt-verify';

function createVerifier(userPoolId: string, clientId: string) {
  return CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: 'id' });
}

const verifiers = new Map<string, ReturnType<typeof createVerifier>>();

/** One per pool and client, so the pool's public keys are fetched once. */
export function idTokenVerifier(userPoolId: string, clientId: string) {
  const key = `${userPoolId}/${clientId}`;
  let verifier = verifiers.get(key);
  if (!verifier) {
    verifier = createVerifier(userPoolId, clientId);
    verifiers.set(key, verifier);
  }
  return verifier;
}

/**
 * Checks the ID token from the sign-in callback before it becomes a session:
 * signature, expiry, issuer, audience and the nonce we sent. Throws otherwise.
 */
export async function verifyIdToken(
  token: string,
  opts: { userPoolId: string; clientId: string; nonce: string },
): Promise<void> {
  const payload = await idTokenVerifier(opts.userPoolId, opts.clientId).verify(token);
  if (!opts.nonce || payload.nonce !== opts.nonce) throw new Error('ID token nonce mismatch');
}
