import { describe, expect, it } from 'vitest';
import { base64UrlFromBytes, idTokenProblem, revocationFor } from './oidc';

// Mobile review MOB-6: the same nonce and revocation behaviour as the web.
const NOW = Date.UTC(2026, 11, 16, 18, 0, 0);
const nowSeconds = Math.floor(NOW / 1000);

function jwt(payload: Record<string, unknown>): string {
  const b64 = btoa(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `e30.${b64}.sig`;
}

const good = { nonce: 'n0nce', aud: 'client', token_use: 'id', exp: nowSeconds + 3600 };
const expected = { nonce: 'n0nce', clientId: 'client' };

describe('idTokenProblem', () => {
  it('accepts a token for this client, with our nonce, not expired', () => {
    expect(idTokenProblem(jwt(good), expected, NOW)).toBeNull();
  });

  it('refuses a missing, different or empty nonce', () => {
    const { nonce: _nonce, ...withoutNonce } = good;
    expect(idTokenProblem(jwt(withoutNonce), expected, NOW)).toBe('nonce_mismatch');
    expect(idTokenProblem(jwt({ ...good, nonce: 'other' }), expected, NOW)).toBe('nonce_mismatch');
    expect(idTokenProblem(jwt({ ...good, nonce: '' }), { ...expected, nonce: '' }, NOW)).toBe(
      'nonce_mismatch',
    );
  });

  it('refuses another client, an access token, an expired or unreadable token', () => {
    expect(idTokenProblem(jwt({ ...good, aud: 'other' }), expected, NOW)).toBe('wrong_audience');
    expect(idTokenProblem(jwt({ ...good, token_use: 'access' }), expected, NOW)).toBe(
      'wrong_token_use',
    );
    expect(idTokenProblem(jwt({ ...good, exp: nowSeconds }), expected, NOW)).toBe('expired');
    expect(idTokenProblem('not-a-jwt', expected, NOW)).toBe('unreadable');
  });
});

describe('base64UrlFromBytes', () => {
  it("matches Node's base64url for any length", () => {
    for (const length of [0, 1, 2, 3, 15, 16, 32]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 97 + 251) % 256);
      expect(base64UrlFromBytes(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
    }
  });

  it('gives 22 characters for 16 bytes, as the web', () => {
    expect(base64UrlFromBytes(new Uint8Array(16).fill(255))).toHaveLength(22);
  });
});

describe('revocationFor', () => {
  const cognito = { domain: 'https://auth.outpost.example', clientId: 'client' };

  it('revokes the refresh token when there is one and Cognito is set up', () => {
    expect(revocationFor({ refreshToken: 'r' }, cognito)).toEqual({
      token: 'r',
      clientId: 'client',
      domain: 'https://auth.outpost.example',
    });
  });

  it('has nothing to revoke in local mode, without a session or without Cognito', () => {
    expect(revocationFor({ refreshToken: null }, cognito)).toBeNull();
    expect(revocationFor(null, cognito)).toBeNull();
    expect(revocationFor({ refreshToken: 'r' }, { domain: '', clientId: 'client' })).toBeNull();
  });
});
