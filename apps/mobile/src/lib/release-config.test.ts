import { describe, expect, it } from 'vitest';
import { isHttpsUrl, releaseConfigProblem, type BuildSettings } from './release-config';

// Mobile review MOB-5: a release build refuses local sign-in and plain http.
const release: BuildSettings = {
  isDev: false,
  authMode: 'cognito',
  apiUrl: 'https://api.outpost.example',
  webUrl: 'https://outpost.example',
  cognitoDomain: 'https://auth.outpost.example',
  cognitoClientId: 'client',
};

describe('releaseConfigProblem', () => {
  it('accepts a Cognito build with https everywhere', () => {
    expect(releaseConfigProblem(release)).toBeNull();
    expect(releaseConfigProblem({ ...release, cognitoDomain: 'auth.outpost.example' })).toBeNull();
  });

  it('lets a development build use local mode and localhost', () => {
    expect(
      releaseConfigProblem({
        isDev: true,
        authMode: undefined,
        apiUrl: undefined,
        webUrl: 'http://localhost:3000',
        cognitoDomain: undefined,
        cognitoClientId: undefined,
      }),
    ).toBeNull();
  });

  it('refuses local mode, including an unset or mistyped mode', () => {
    for (const authMode of [undefined, '', 'local', 'Cognito ', 'cognto'])
      expect(releaseConfigProblem({ ...release, authMode })).toBe('local_auth');
  });

  it('refuses a Cognito build without a domain or client ID', () => {
    expect(releaseConfigProblem({ ...release, cognitoDomain: '' })).toBe('cognito_unset');
    expect(releaseConfigProblem({ ...release, cognitoClientId: ' ' })).toBe('cognito_unset');
    expect(releaseConfigProblem({ ...release, cognitoDomain: 'http://auth.outpost.example' })).toBe(
      'insecure_cognito_domain',
    );
  });

  it('refuses an http, unset or malformed API or web URL', () => {
    for (const apiUrl of [undefined, '', 'http://api.outpost.example', 'api.outpost.example'])
      expect(releaseConfigProblem({ ...release, apiUrl })).toBe('insecure_api_url');
    expect(releaseConfigProblem({ ...release, webUrl: undefined })).toBe('insecure_web_url');
    expect(releaseConfigProblem({ ...release, webUrl: 'http://localhost:3000' })).toBe(
      'insecure_web_url',
    );
  });
});

describe('isHttpsUrl', () => {
  it('takes https with an optional port and path only', () => {
    expect(isHttpsUrl('https://api.outpost.example:8443/v1')).toBe(true);
    expect(isHttpsUrl('HTTPS://api.outpost.example')).toBe(true);
    expect(isHttpsUrl('https://user:pass@api.outpost.example')).toBe(false);
    expect(isHttpsUrl('https://api.outpost .example')).toBe(false);
    expect(isHttpsUrl('ftp://api.outpost.example')).toBe(false);
  });
});
