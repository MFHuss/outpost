import { describe, expect, it } from 'vitest';
import { cognitoDiscovery, logoutUrl, REDIRECT_URI } from './cognito';

describe('cognito endpoints', () => {
  it('builds the managed login endpoints from the domain', () => {
    const d = cognitoDiscovery('outpost-dev.auth.ca-west-1.amazoncognito.com/');
    expect(d.authorizationEndpoint).toBe(
      'https://outpost-dev.auth.ca-west-1.amazoncognito.com/oauth2/authorize',
    );
    expect(d.tokenEndpoint).toMatch(/\/oauth2\/token$/);
    expect(d.revocationEndpoint).toMatch(/\/oauth2\/revoke$/);
  });

  it('builds the logout URL with the app sign-out redirect', () => {
    expect(logoutUrl('https://x.auth.example', 'client123')).toBe(
      'https://x.auth.example/logout?client_id=client123&logout_uri=outpost%3A%2F%2Fauth%2Fsigned-out',
    );
  });

  it('uses the outpost scheme for the callback', () => {
    expect(REDIRECT_URI).toBe('outpost://auth/callback');
  });
});
