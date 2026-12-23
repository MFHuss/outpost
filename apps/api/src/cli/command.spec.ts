import type { PoolConfig } from 'pg';

const TOKEN = 'db.internal:5432/?Action=connect&X-Amz-Signature=abc123';
const state = vi.hoisted(() => ({
  configs: [] as unknown[],
  signers: [] as unknown[],
  closed: 0,
  failWith: undefined as Error | undefined,
}));

vi.mock('../load-env.js', () => ({}));
vi.mock('@aws-sdk/rds-signer', () => ({
  Signer: class {
    constructor(options: unknown) {
      state.signers.push(options);
    }
    getAuthToken = async () => TOKEN;
  },
}));
vi.mock('@prisma/adapter-pg', () => ({
  PrismaPg: class {
    constructor(config: unknown) {
      state.configs.push(config);
    }
  },
}));
// A client whose every lookup answers "nothing there", or fails.
vi.mock('../generated/prisma/client.js', async (original) => {
  const findUnique = async () => {
    if (state.failWith) throw state.failWith;
    return null;
  };
  return {
    ...(await original<object>()),
    PrismaClient: class {
      user = { findUnique };
      profile = { findUnique };
      refund = { findUnique };
      city = { upsert: () => Promise.reject(state.failWith ?? new Error('refused')) };
      $transaction = (run: (tx: unknown) => unknown) => run(this);
      $queryRaw = async () => [];
      $disconnect = async () => {
        state.closed += 1;
      };
    },
  };
});
vi.mock('pg', async (original) => {
  const actual = await original<{ default: object }>();
  class Client {
    constructor(config: unknown) {
      state.configs.push(config);
    }
    connect = () => Promise.reject(state.failWith ?? new Error('refused'));
    end = async () => {
      state.closed += 1;
    };
  }
  return { ...actual, Client, default: { ...actual.default, Client } };
});

const { describeError } = await import('./command.js');

const REFUND = '00000000-0000-4000-8000-000000000001';
const LOAD: Record<string, () => Promise<unknown>> = {
  'grant-role': () => import('./grant-role.js'),
  'trust-host': () => import('./trust-host.js'),
  'settle-refund': () => import('./settle-refund.js'),
  'restore-check': () => import('./restore-check.js'),
  seed: () => import('../seed.js'),
};
const COMMANDS: [string, string[], number][] = [
  ['grant-role', ['someone@example.com', 'admin'], 1],
  ['trust-host', ['someone@example.com'], 1],
  ['settle-refund', [REFUND, '--check-only'], 1],
  ['restore-check', [], 2],
  ['seed', [], 1],
];
const PARTS = { DB_HOST: 'db.internal', DB_PORT: '5432', DB_NAME: 'outpost', DB_USER: 'app' };
const IAM = { ...PARTS, DB_AUTH: 'iam', DB_REGION: 'ca-west-1' };
// Database settings only: no command may need the rest of the environment here.
const UNSET = [
  'APP_ENV',
  'AUTH_MODE',
  'DATABASE_URL',
  'DB_HOST',
  'DB_PASSWORD',
  'DB_AUTH',
  'DB_REGION',
];

let printed: string[];

async function run(name: string, args: string[], env: Record<string, string>) {
  for (const key of UNSET) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  process.argv = ['node', name, ...args];
  vi.resetModules();
  await LOAD[name]!();
}

const argv = process.argv;
beforeEach(() => {
  Object.assign(state, { configs: [], signers: [], closed: 0, failWith: undefined });
  printed = [];
  for (const method of ['error', 'warn'] as const)
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(args.join(' ')));
});
afterEach(() => {
  process.argv = argv;
  process.exitCode = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Each run loads its command afresh, and the first load is slow on a cold cache.
describe('operator commands', { timeout: 30_000 }, () => {
  it.each(COMMANDS)('%s signs in with an IAM token when DB_AUTH=iam', async (name, args, code) => {
    await run(name, args, IAM);
    expect(state.configs).toHaveLength(1);
    const config = state.configs[0] as PoolConfig;
    expect(config).toMatchObject({
      host: 'db.internal',
      user: 'app',
      ssl: { rejectUnauthorized: true },
    });
    expect(config.connectionString).toBeUndefined();
    expect(await (config.password as () => Promise<string>)()).toBe(TOKEN);
    expect(state.signers).toEqual([
      { hostname: 'db.internal', port: 5432, username: 'app', region: 'ca-west-1' },
    ]);
    // Nothing was found, so it refused, and it closed what it opened.
    expect(process.exitCode).toBe(code);
    expect(state.closed).toBe(1);
  });

  it.each(COMMANDS)('%s signs in with the URL or the password otherwise', async (name, args) => {
    await run(name, args, { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' });
    await run(name, args, { ...PARTS, DB_PASSWORD: 'pass/word' });
    expect(state.configs.map((c) => (c as PoolConfig).connectionString)).toEqual([
      'postgresql://u:p@localhost:5432/db',
      'postgresql://app:pass%2Fword@db.internal:5432/outpost?sslmode=verify-full',
    ]);
    expect(state.signers).toHaveLength(0);
  });

  it.each(COMMANDS)('%s prints no secret when the database fails', async (name, args, code) => {
    state.failWith = Object.assign(
      new Error(`no entry for postgresql://u:hunter2@h/db with ${TOKEN}`),
      { code: 'P1000', input: 'postgresql://u:hunter2@h/db' },
    );
    await run(name, args, IAM);
    expect(printed.join('\n')).toContain('no entry for [connection string] with [token] (P1000)');
    expect(printed.join('\n')).not.toMatch(/hunter2|abc123|example\.com/);
    expect(process.exitCode).toBe(code);
    expect(state.closed).toBe(1);
  });

  it.each(COMMANDS)('%s fails when no database is configured', async (name, args, code) => {
    await run(name, args, {});
    expect(printed.join('\n')).toContain('Set DATABASE_URL, or DB_HOST');
    expect(state.configs).toHaveLength(0);
    expect(process.exitCode).toBe(code);
  });
});

describe('seed --dev', { timeout: 30_000 }, () => {
  const DATABASE_URL = 'postgresql://u:p@localhost:5432/db';

  it.each(['staging', 'prod', ''])('is refused before connecting when APP_ENV=%j', async (env) => {
    await run('seed', ['--dev'], { DATABASE_URL, APP_ENV: env });
    expect(printed.join('\n')).toContain('only allowed when APP_ENV is local or dev');
    expect(state.configs).toHaveLength(0);
    expect(process.exitCode).toBe(1);
  });

  it.each(['local', 'dev'])('goes ahead when APP_ENV=%s', async (env) => {
    await run('seed', ['--dev'], { DATABASE_URL, APP_ENV: env });
    expect(state.configs).toHaveLength(1);
  });
});

describe('describeError', () => {
  it('keeps the cause of a Prisma error and leaves out the call and its arguments', () => {
    const error = Object.assign(
      new Error(
        "\nInvalid `prisma.user.findUnique()` invocation:\n\n{ where: { email: 'someone@example.com' } }\n\nCan't reach database server at db:5432",
      ),
      { code: 'P1001' },
    );
    expect(describeError(error)).toBe("Can't reach database server at db:5432 (P1001)");
  });

  it('keeps every line of any other error', () => {
    expect(describeError(new Error('Invalid environment:\n  APP_ENV: required'))).toBe(
      'Invalid environment:\n  APP_ENV: required',
    );
  });
});
