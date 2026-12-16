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

  it('builds a TLS database URL from RDS secret parts', () => {
    const env = loadEnv({
      APP_ENV: 'dev',
      AUTH_MODE: 'cognito',
      COGNITO_USER_POOL_ID: 'ca-west-1_abc',
      COGNITO_CLIENT_ID: 'client',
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
