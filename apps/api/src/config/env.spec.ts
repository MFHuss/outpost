import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  LOCAL_AUTH_SECRET: 'x'.repeat(32),
};

describe('loadEnv', () => {
  it('accepts local auth on a developer machine', () => {
    expect(loadEnv({ ...base, APP_ENV: 'local', AUTH_MODE: 'local' }).AUTH_MODE).toBe('local');
  });

  it.each(['dev', 'staging', 'prod'])('refuses local auth when APP_ENV=%s', (APP_ENV) => {
    expect(() => loadEnv({ ...base, APP_ENV, AUTH_MODE: 'local' })).toThrow(
      /AUTH_MODE=local is only allowed/,
    );
  });

  describe('VENUE_REQUESTS (ADR 0049)', () => {
    const cognito = {
      ...base,
      AUTH_MODE: 'cognito',
      COGNITO_USER_POOL_ID: 'ca-west-1_abc',
      COGNITO_CLIENT_ID: 'client',
      EXPO_ACCESS_TOKEN: 'token',
      // Required outside local (B032).
      APP_URL: 'https://outpost.example',
      FIELD_ENCRYPTION: 'kms',
      FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:000000000000:key/x',
      MEDIA_MODERATION_REGION: 'us-west-2',
    };

    it('is on by default only on a developer machine', () => {
      expect(loadEnv({ ...base, APP_ENV: 'local', AUTH_MODE: 'local' }).VENUE_REQUESTS).toBe('on');
      for (const APP_ENV of ['dev', 'staging', 'prod']) {
        expect(loadEnv({ ...cognito, APP_ENV }).VENUE_REQUESTS).toBe('off');
      }
    });

    it('follows an explicit setting and refuses anything else', () => {
      expect(loadEnv({ ...cognito, APP_ENV: 'staging', VENUE_REQUESTS: 'on' }).VENUE_REQUESTS).toBe(
        'on',
      );
      expect(
        loadEnv({ ...base, APP_ENV: 'local', AUTH_MODE: 'local', VENUE_REQUESTS: 'off' })
          .VENUE_REQUESTS,
      ).toBe('off');
      expect(() => loadEnv({ ...cognito, APP_ENV: 'prod', VENUE_REQUESTS: 'yes' })).toThrow();
    });
  });

  it('requires Cognito settings in cognito mode', () => {
    expect(() => loadEnv({ ...base, APP_ENV: 'dev', AUTH_MODE: 'cognito' })).toThrow(
      /COGNITO_USER_POOL_ID/,
    );
  });

  describe('EXPO_ACCESS_TOKEN', () => {
    const deployed = {
      ...base,
      AUTH_MODE: 'cognito',
      COGNITO_USER_POOL_ID: 'ca-west-1_abc',
      COGNITO_CLIENT_ID: 'client',
      APP_URL: 'https://outpost.example',
      FIELD_ENCRYPTION: 'kms',
      FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:000000000000:key/x',
      MEDIA_MODERATION_REGION: 'us-west-2',
    };

    it.each(['staging', 'prod'])('is required when APP_ENV=%s', (APP_ENV) => {
      expect(() => loadEnv({ ...deployed, APP_ENV })).toThrow(/EXPO_ACCESS_TOKEN is required/);
      expect(loadEnv({ ...deployed, APP_ENV, EXPO_ACCESS_TOKEN: 'token' }).EXPO_ACCESS_TOKEN).toBe(
        'token',
      );
    });

    it.each(['local', 'dev'])('is optional when APP_ENV=%s', (APP_ENV) => {
      expect(loadEnv({ ...deployed, APP_ENV }).EXPO_ACCESS_TOKEN).toBeUndefined();
    });
  });

  describe('settings Terraform always sets (B032)', () => {
    // What envs/<env> passes a deployed task, minus the one under test.
    const deployed = {
      ...base,
      AUTH_MODE: 'cognito',
      COGNITO_USER_POOL_ID: 'ca-west-1_abc',
      COGNITO_CLIENT_ID: 'client',
      EXPO_ACCESS_TOKEN: 'token',
      APP_URL: 'https://outpost.example',
      FIELD_ENCRYPTION: 'kms',
      FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:000000000000:key/x',
      MEDIA_MODERATION_REGION: 'us-west-2',
      MEDIA_PUBLIC_BASE_URL: 'https://d111.cloudfront.example',
      MEDIA_CDN_DISTRIBUTION_ID: 'E2ABC',
    };

    it.each(['dev', 'staging', 'prod'])('starts with them when APP_ENV=%s', (APP_ENV) => {
      expect(loadEnv({ ...deployed, APP_ENV }).APP_URL).toBe('https://outpost.example');
    });

    it.each(['dev', 'staging', 'prod'])('refuses a missing APP_URL when APP_ENV=%s', (APP_ENV) => {
      expect(() => loadEnv({ ...deployed, APP_ENV, APP_URL: undefined })).toThrow(
        /APP_URL is required/,
      );
      expect(() => loadEnv({ ...deployed, APP_ENV, APP_URL: '' })).toThrow(/APP_URL is required/);
    });

    it('keeps the localhost default on a developer machine', () => {
      const env = loadEnv({ ...base, APP_ENV: 'local', AUTH_MODE: 'local' });
      expect(env.APP_URL).toBe('http://localhost:3000');
    });

    it.each([
      ['dev', 'http://localhost:3000'],
      ['staging', 'http://localhost:3000'],
      ['prod', 'https://localhost'],
      ['prod', 'https://LOCALHOST'],
      ['prod', 'https://localhost.'],
      ['prod', 'https://app.localhost'],
      ['prod', 'https://127.0.0.1'],
      ['prod', 'https://0x7f.1'],
      ['prod', 'https://10.0.0.5'],
      ['prod', 'https://192.168.1.10:8443'],
      ['prod', 'https://[::1]'],
      ['prod', 'https://[fd00::1]'],
      ['prod', 'http://outpost.example'],
    ])('refuses on %s APP_URL=%s', (APP_ENV, APP_URL) => {
      expect(() => loadEnv({ ...deployed, APP_ENV, APP_URL })).toThrow(/public https origin/);
    });

    it.each([
      'https://user@outpost.example',
      'https://user:pass@outpost.example',
      'https://@outpost.example',
      'https://outpost.example/app',
      'https://outpost.example//',
      'https://outpost.example?x=1',
      'https://outpost.example?',
      'https://outpost.example#top',
      'ftp://outpost.example',
      'not a url',
    ])('refuses APP_URL=%s, which is more than an origin, without printing it', (APP_URL) => {
      let message = '';
      try {
        loadEnv({ ...deployed, APP_ENV: 'prod', APP_URL, FIELD_ENCRYPTION: '' });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/APP_URL must be an origin only/);
      // The other problems are still listed, and the value is not.
      expect(message).toMatch(/FIELD_ENCRYPTION is required/);
      expect(message).not.toContain(APP_URL);
    });

    it.each([
      ['https://outpost.example/', 'https://outpost.example'],
      ['https://Outpost.Example', 'https://outpost.example'],
      ['https://outpost.example:8443/', 'https://outpost.example:8443'],
    ])('keeps APP_URL=%s as the origin %s, so links get no double slash', (APP_URL, origin) => {
      const env = loadEnv({ ...deployed, APP_ENV: 'prod', APP_URL });
      expect(env.APP_URL).toBe(origin);
      expect(`${env.APP_URL}/e/bow-river-swim`).toBe(`${origin}/e/bow-river-swim`);
    });

    it('applies the origin rule on a developer machine too', () => {
      const local = { ...base, APP_ENV: 'local', AUTH_MODE: 'local' };
      expect(loadEnv({ ...local, APP_URL: 'http://localhost:3000/' }).APP_URL).toBe(
        'http://localhost:3000',
      );
      expect(() => loadEnv({ ...local, APP_URL: 'http://localhost:3000/app' })).toThrow(
        /origin only/,
      );
    });

    it.each(['dev', 'prod'])('refuses a missing FIELD_ENCRYPTION when APP_ENV=%s', (APP_ENV) => {
      expect(() => loadEnv({ ...deployed, APP_ENV, FIELD_ENCRYPTION: '' })).toThrow(
        /FIELD_ENCRYPTION is required/,
      );
    });

    it('refuses a CDN base URL without the distribution to purge', () => {
      expect(() =>
        loadEnv({ ...deployed, APP_ENV: 'prod', MEDIA_CDN_DISTRIBUTION_ID: undefined }),
      ).toThrow(/MEDIA_CDN_DISTRIBUTION_ID is required/);
      // enable_media_cdn = false: neither is set, and the API still starts (Terraform warns).
      const env = loadEnv({
        ...deployed,
        APP_ENV: 'prod',
        MEDIA_PUBLIC_BASE_URL: undefined,
        MEDIA_CDN_DISTRIBUTION_ID: undefined,
      });
      expect(env.MEDIA_CDN_DISTRIBUTION_ID).toBeUndefined();
    });
  });

  // ADR 0063: photos are checked in the US, never by a silent default.
  describe('MEDIA_MODERATION_REGION', () => {
    const deployed = {
      ...base,
      AUTH_MODE: 'cognito',
      COGNITO_USER_POOL_ID: 'ca-west-1_abc',
      COGNITO_CLIENT_ID: 'client',
      EXPO_ACCESS_TOKEN: 'token',
      APP_URL: 'https://outpost.example',
      FIELD_ENCRYPTION: 'kms',
      FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:000000000000:key/x',
    };

    it.each(['dev', 'staging', 'prod'])('is required when APP_ENV=%s', (APP_ENV) => {
      for (const MEDIA_MODERATION_REGION of [undefined, '']) {
        expect(() => loadEnv({ ...deployed, APP_ENV, MEDIA_MODERATION_REGION })).toThrow(
          /MEDIA_MODERATION_REGION is required/,
        );
      }
      expect(
        loadEnv({ ...deployed, APP_ENV, MEDIA_MODERATION_REGION: 'us-west-2' })
          .MEDIA_MODERATION_REGION,
      ).toBe('us-west-2');
    });

    it.each(['ca-west-1', 'ca-central-1', 'eu-west-1', 'Oregon'])(
      'refuses %s',
      (MEDIA_MODERATION_REGION) => {
        expect(() => loadEnv({ ...deployed, APP_ENV: 'prod', MEDIA_MODERATION_REGION })).toThrow(
          /MEDIA_MODERATION_REGION/,
        );
      },
    );

    it('is optional on a developer machine', () => {
      expect(
        loadEnv({ ...base, APP_ENV: 'local', AUTH_MODE: 'local' }).MEDIA_MODERATION_REGION,
      ).toBeUndefined();
    });
  });

  it('builds a TLS database URL from RDS secret parts', () => {
    const env = loadEnv({
      APP_ENV: 'dev',
      AUTH_MODE: 'cognito',
      COGNITO_USER_POOL_ID: 'ca-west-1_abc',
      COGNITO_CLIENT_ID: 'client',
      APP_URL: 'https://outpost.example',
      FIELD_ENCRYPTION: 'kms',
      FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:000000000000:key/x',
      MEDIA_MODERATION_REGION: 'us-west-2',
      DB_HOST: 'db.internal',
      DB_NAME: 'outpost',
      DB_USER: 'outpost',
      DB_PASSWORD: 'p@ss/word',
    });
    expect(env.databaseUrl).toBe(
      'postgresql://outpost:p%40ss%2Fword@db.internal:5432/outpost?sslmode=verify-full',
    );
  });
});
