import { loadEnv } from '../config/env.js';
import { iamPasswordProvider, poolConfigFor } from './database-connection.js';

const signerOptions: unknown[] = [];
let tokenCalls = 0;
vi.mock('@aws-sdk/rds-signer', () => ({
  Signer: class {
    constructor(options: unknown) {
      signerOptions.push(options);
    }
    async getAuthToken() {
      tokenCalls += 1;
      return `token-${tokenCalls}`;
    }
  },
}));

const cognito = {
  APP_ENV: 'dev',
  AUTH_MODE: 'cognito',
  COGNITO_USER_POOL_ID: 'ca-west-1_abc',
  COGNITO_CLIENT_ID: 'client',
};
const iam = {
  ...cognito,
  DB_AUTH: 'iam',
  DB_HOST: 'db.internal',
  DB_PORT: '5433',
  DB_NAME: 'outpost',
  DB_USER: 'outpost_app',
  DB_REGION: 'ca-west-1',
};

describe('database connection (ADR 0022)', () => {
  beforeEach(() => {
    signerOptions.length = 0;
    tokenCalls = 0;
  });

  it('master mode is the connection URL and nothing else, as before', () => {
    const env = loadEnv({ ...cognito, DATABASE_URL: 'postgresql://u:p@localhost:5432/db' });
    expect(env.DB_AUTH).toBe('master');
    expect(poolConfigFor(env)).toEqual({ connectionString: 'postgresql://u:p@localhost:5432/db' });
    expect(signerOptions).toHaveLength(0);
  });

  it('IAM mode uses discrete fields, TLS with verification and no connection string', () => {
    const config = poolConfigFor(loadEnv(iam));
    expect(config).toMatchObject({
      host: 'db.internal',
      port: 5433,
      database: 'outpost',
      user: 'outpost_app',
      ssl: { rejectUnauthorized: true },
    });
    expect(config.connectionString).toBeUndefined();
    expect(typeof config.password).toBe('function');
  });

  it('asks for a fresh token each time a connection opens', async () => {
    const config = poolConfigFor(loadEnv(iam));
    const password = config.password as () => Promise<string>;
    expect(await password()).toBe('token-1');
    expect(await password()).toBe('token-2');
    // The signer is built once, for the app role on this instance and region.
    expect(signerOptions).toEqual([
      { hostname: 'db.internal', port: 5433, username: 'outpost_app', region: 'ca-west-1' },
    ]);
  });

  it('passes a signing failure to the caller instead of hiding it', async () => {
    const provider = iamPasswordProvider(loadEnv(iam), () => ({
      getAuthToken: () => Promise.reject(new Error('no credentials')),
    }));
    await expect(provider()).rejects.toThrow('no credentials');
  });
});

describe('DB_AUTH in loadEnv', () => {
  it('needs the host, name, user and region, and no password or URL', () => {
    expect(() => loadEnv({ ...iam, DB_REGION: '' })).toThrow(/DB_AUTH=iam needs/);
    expect(() => loadEnv({ ...iam, DB_PASSWORD: 'x' })).toThrow(/does not use DATABASE_URL/);
    expect(() => loadEnv({ ...iam, DATABASE_URL: 'postgresql://u:p@h/d' })).toThrow(
      /does not use DATABASE_URL/,
    );
    expect(loadEnv(iam).databaseUrl).toBeUndefined();
  });

  it('rejects an unknown mode, and master still needs a URL or a password', () => {
    expect(() => loadEnv({ ...cognito, DATABASE_URL: 'x://y', DB_AUTH: 'kerberos' })).toThrow();
    expect(() => loadEnv({ ...cognito, DB_HOST: 'h', DB_NAME: 'n', DB_USER: 'u' })).toThrow(
      /DB_PASSWORD/,
    );
  });
});
