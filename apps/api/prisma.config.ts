import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/** Where the image keeps the RDS certificate bundle (apps/api/Dockerfile). */
export const RDS_CA_BUNDLE = '/opt/rds/global-bundle.pem';

/**
 * Locally and in CI, DATABASE_URL comes from .env or the job and is used as
 * it is: those databases have no TLS, and nothing below applies to them. In
 * AWS the task gets DB_HOST, DB_PORT and DB_NAME as plain variables and
 * DB_USER / DB_PASSWORD from the RDS managed secret, so the URL is assembled
 * here (the migrate task runs `prisma migrate deploy`). The app itself builds
 * the same URL in src/config/env.ts.
 *
 * TLS (SOC-APP-14): the app's `pg` driver takes `sslmode=verify-full`, but
 * `prisma migrate` runs Prisma's own schema engine, which knows only
 * `disable`, `prefer` and `require`. Checked 2026-12-16 with prisma 7.10.1
 * against a local Postgres:
 * - `sslmode=verify-full` is read as `prefer`: it connected to a server
 *   without TLS, and to a TLS server with a certificate from the wrong CA;
 * - `sslmode=require&sslaccept=strict` checks the chain and the host name;
 * - `sslcert=<file>` trusts only the first certificate in the file, so it
 *   cannot take the RDS bundle (one root per region);
 * - the engine's OpenSSL also reads `SSL_CERT_FILE`, and from there it uses
 *   every certificate in the bundle.
 * So the URL asks for `require` + `strict`, and SSL_CERT_FILE points the
 * engine (a child process, which inherits it) at the RDS bundle. Node itself
 * ignores SSL_CERT_FILE. UNVERIFIED against real RDS.
 */
export function migrateDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL) return withMigrationTimeouts(env.DATABASE_URL);
  const { DB_HOST, DB_PORT = '5432', DB_NAME, DB_USER, DB_PASSWORD } = env;
  if (!DB_HOST || !DB_NAME || !DB_USER || !DB_PASSWORD) {
    // `prisma generate` needs no database, so don't fail here.
    return 'postgresql://unset@localhost:5432/unset';
  }
  // Read by the schema engine, which this process starts (see above).
  env.SSL_CERT_FILE ??= RDS_CA_BUNDLE;
  return withMigrationTimeouts(
    `postgresql://${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASSWORD)}` +
      `@${DB_HOST}:${DB_PORT}/${DB_NAME}?sslmode=require&sslaccept=strict`,
  );
}

/**
 * Timeouts for every session the migrate task opens (F014). A migration that
 * alters a busy table (`ALTER TABLE events ...`) waits for its lock behind any
 * open transaction, and every later query on that table queues behind it: the
 * site freezes for as long as the longest transaction. With `lock_timeout` the
 * migration gives up after 5 s instead and the deploy stops before any new
 * task starts (docs/architecture/data-model.md, "When a migration times out").
 * `statement_timeout` caps one statement; anything longer, such as an index on
 * a large table, is run by hand. A URL that already sets `options` is kept as
 * it is, so an operator can run one migration with other limits.
 */
export const MIGRATION_LOCK_TIMEOUT = '5s';
export const MIGRATION_STATEMENT_TIMEOUT = '5min';

function withMigrationTimeouts(url: string): string {
  if (/[?&]options=/.test(url)) return url;
  const options = `-c lock_timeout=${MIGRATION_LOCK_TIMEOUT} -c statement_timeout=${MIGRATION_STATEMENT_TIMEOUT}`;
  return `${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent(options)}`;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: migrateDatabaseUrl() },
});
