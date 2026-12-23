import { Signer } from '@aws-sdk/rds-signer';
import type { PoolConfig } from 'pg';
import type { Env } from '../config/env.js';

/**
 * How the API, the worker and the operator commands (cli/command.ts) open
 * database connections (ADR 0022).
 *
 * - `DB_AUTH=master` (the default): one connection URL, built in `config/env.ts`
 *   from `DATABASE_URL` or from the RDS-managed secret's parts. Exactly what
 *   the app did before IAM auth existed.
 * - `DB_AUTH=iam`: no password is held. Each new connection asks the AWS SDK
 *   for a token that RDS accepts as the password for the app role, and the
 *   token is only checked when the connection opens, so a pooled connection
 *   that outlives it keeps working.
 *
 * UNVERIFIED: not run against a real RDS instance. There is no AWS account yet.
 */

type IamEnv = Pick<Env, 'DB_HOST' | 'DB_PORT' | 'DB_NAME' | 'DB_USER' | 'DB_REGION'>;

/** The part of `Signer` used here, so tests can stand in for it. */
export interface TokenSigner {
  getAuthToken(): Promise<string>;
}

/**
 * Returns a function for `pg`'s `password` option. `pg` calls it every time it
 * opens a connection and awaits the result, so each new connection gets a token
 * signed just now (valid 15 minutes, UNVERIFIED). Signing is local, using the
 * task role's credentials from the SDK's own cache, so nothing is cached here.
 */
export function iamPasswordProvider(
  env: IamEnv,
  createSigner: (options: ConstructorParameters<typeof Signer>[0]) => TokenSigner = (options) =>
    new Signer(options),
): () => Promise<string> {
  const signer = createSigner({
    hostname: env.DB_HOST!,
    port: env.DB_PORT,
    username: env.DB_USER!,
    region: env.DB_REGION!,
  });
  return () => signer.getAuthToken();
}

/**
 * How long opening one connection may take, in both modes. `pg` waits forever
 * by default, so a stalled TCP connect, or in IAM mode a credential lookup that
 * hangs inside the password function, would hold a request (and the pool slot)
 * until the load balancer gave up. Five seconds is far above a normal connect
 * inside the VPC (milliseconds) and above the SDK's own metadata-endpoint
 * timeouts (UNVERIFIED; about a second each), and short enough to fail a
 * request and let the next one retry. It bounds the connection attempt only,
 * not queries.
 *
 * No statement timeout is set on the pool: it would also apply to the
 * housekeeping sweep and future export jobs, which can legitimately run long.
 * The readiness probe bounds its own query (SOC-APP-12).
 */
export const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * The argument for `new PrismaPg(...)`: the connection URL in master mode, as
 * before; discrete fields and a password function in IAM mode. In IAM mode
 * there is no connection string, because a URL's fields override the explicit
 * ones in `pg`.
 */
export function poolConfigFor(
  env: Pick<Env, 'DB_AUTH' | 'databaseUrl'> & IamEnv,
  createSigner?: Parameters<typeof iamPasswordProvider>[1],
): PoolConfig {
  if (env.DB_AUTH !== 'iam') {
    return { connectionString: env.databaseUrl, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS };
  }
  return {
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    host: env.DB_HOST,
    port: env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
    password: iamPasswordProvider(env, createSigner),
    // Verify the certificate and the host name, as `sslmode=verify-full` does in
    // master mode. The RDS CA bundle is trusted through NODE_EXTRA_CA_CERTS (Dockerfile).
    ssl: { rejectUnauthorized: true },
  };
}
