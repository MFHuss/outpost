import { RECENT_SIGN_IN_SECONDS, signedInWithin } from './recent-sign-in.js';
import { LocalTokenVerifier } from './token-verifier.js';

// SOC-APP-18 (ADR 0054): how recent a staff sign-in is, failing closed.
describe('signedInWithin', () => {
  const now = Date.UTC(2026, 11, 16, 17, 0, 0);
  const secondsAgo = (s: number) => Math.floor(now / 1000) - s;

  it('accepts a sign-in inside the window and refuses one outside it', () => {
    expect(
      signedInWithin(secondsAgo(RECENT_SIGN_IN_SECONDS - 1), RECENT_SIGN_IN_SECONDS, now),
    ).toBe(true);
    expect(
      signedInWithin(secondsAgo(RECENT_SIGN_IN_SECONDS + 1), RECENT_SIGN_IN_SECONDS, now),
    ).toBe(false);
  });

  it('treats a missing, malformed or future auth_time as too old', () => {
    expect(signedInWithin(undefined, RECENT_SIGN_IN_SECONDS, now)).toBe(false);
    expect(signedInWithin(Number.NaN, RECENT_SIGN_IN_SECONDS, now)).toBe(false);
    expect(signedInWithin(secondsAgo(-3600), RECENT_SIGN_IN_SECONDS, now)).toBe(false);
    // A little clock skew is allowed.
    expect(signedInWithin(secondsAgo(-30), RECENT_SIGN_IN_SECONDS, now)).toBe(true);
  });
});

describe('LocalTokenVerifier auth_time', () => {
  const verifier = new LocalTokenVerifier('unit-test-secret-that-is-at-least-32-chars');

  it('stamps the sign-in time, and a test can sign an older one', async () => {
    const fresh = await verifier.verify(await verifier.sign({ sub: 'local-a', email: 'a@x.ca' }));
    expect(Math.abs(fresh.authTime! - Date.now() / 1000)).toBeLessThan(5);
    const old = Math.floor(Date.now() / 1000) - 3600;
    const stale = await verifier.verify(
      await verifier.sign({ sub: 'local-a', email: 'a@x.ca' }, old),
    );
    expect(stale.authTime).toBe(old);
  });
});
