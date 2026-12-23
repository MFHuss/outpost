import { loadEnv } from '../config/env.js';
import { createServer, type Server } from 'node:net';
import { Pool } from 'pg';
import {
  CONNECTION_TIMEOUT_MS,
  iamPasswordProvider,
  poolConfigFor,
} from './database-connection.js';
import { PrismaService, STARTUP_CHECK_TIMEOUT_MS } from './prisma.service.js';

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
  // Required outside local (B032).
  APP_URL: 'https://outpost.example',
  FIELD_ENCRYPTION: 'kms',
  FIELD_ENCRYPTION_KEY_ID: 'arn:aws:kms:ca-west-1:1:key/x',
  MEDIA_MODERATION_REGION: 'us-west-2',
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
    expect(poolConfigFor(env)).toEqual({
      connectionString: 'postgresql://u:p@localhost:5432/db',
      connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    });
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
    expect(config.connectionTimeoutMillis).toBe(CONNECTION_TIMEOUT_MS);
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
    for (const missing of ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_REGION']) {
      expect(() => loadEnv({ ...iam, [missing]: '' }), missing).toThrow(/DB_AUTH=iam needs/);
      const { [missing]: _left, ...without } = iam as Record<string, string>;
      expect(() => loadEnv(without), `${missing} unset`).toThrow(/DB_AUTH=iam needs/);
    }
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

/** A server that speaks just enough Postgres to ask for a password and accept it. */
function fakePostgres(): Promise<{ server: Server; port: number; passwords: string[] }> {
  const passwords: string[] = [];
  const server = createServer((socket) => {
    let started = false;
    socket.on('data', (chunk) => {
      if (!started) {
        started = true;
        // AuthenticationCleartextPassword
        socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 3]));
      } else if (chunk[0] === 0x70) {
        // PasswordMessage: 'p', int32 length, password, NUL
        passwords.push(chunk.subarray(5, chunk.length - 1).toString());
        // AuthenticationOk, then ReadyForQuery
        socket.write(Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]));
      }
    });
    socket.on('error', () => {});
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as { port: number }).port, passwords }),
    ),
  );
}

describe('pg and the password function', () => {
  beforeEach(() => {
    tokenCalls = 0;
  });

  it('is called for each new connection, and its result is what the server receives', async () => {
    const { server, port, passwords } = await fakePostgres();
    const config = poolConfigFor(loadEnv({ ...iam, DB_HOST: '127.0.0.1', DB_PORT: String(port) }));
    // Plain TCP for the fake server; everything else is the real configuration.
    const pool = new Pool({ ...config, ssl: false, max: 2 });
    try {
      const [a, b] = await Promise.all([pool.connect(), pool.connect()]);
      expect(passwords.sort()).toEqual(['token-1', 'token-2']);
      expect(tokenCalls).toBe(2);
      a.release();
      b.release();
    } finally {
      await pool.end();
      server.close();
    }
  });
});

describe('PrismaService start-up (ADR 0022, ADR 0055)', () => {
  const master = { ...cognito, DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };
  const spyQuery = (service: PrismaService) =>
    vi.spyOn(service as unknown as { $queryRaw: () => Promise<unknown> }, '$queryRaw');
  afterEach(() => vi.useRealTimers());

  it('in IAM mode runs SELECT 1 first, so a bad role or region stops the process', async () => {
    const service = new PrismaService(loadEnv(iam));
    const query = spyQuery(service).mockRejectedValue(new Error('PAM authentication failed'));
    await expect(service.onModuleInit()).rejects.toThrow(/DB_AUTH=iam.*PAM authentication failed/);
    expect(query).toHaveBeenCalledOnce();
  });

  it('in master mode also runs SELECT 1, so a release that cannot reach the database never listens', async () => {
    const service = new PrismaService(loadEnv(master));
    const query = spyQuery(service).mockRejectedValue(new Error('password authentication failed'));
    await expect(service.onModuleInit()).rejects.toThrow(/DB_AUTH=master.*password authentication/);
    expect(query).toHaveBeenCalledOnce();
  });

  it('starts when the database answers', async () => {
    const service = new PrismaService(loadEnv(master));
    spyQuery(service).mockResolvedValue([{ '?column?': 1 }]);
    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });

  it('gives up on a database that never answers instead of hanging the start', async () => {
    vi.useFakeTimers();
    const service = new PrismaService(loadEnv(master));
    spyQuery(service).mockReturnValue(new Promise(() => {}));
    const outcome = expect(service.onModuleInit()).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(STARTUP_CHECK_TIMEOUT_MS + 1);
    await outcome;
  });
});
