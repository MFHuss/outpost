// Restore drill data check (SOC-APP-10, ADR 0042). Run once as an ECS task in
// the -migrate image with DB_HOST pointed at the drill instance:
//   node dist/cli/restore-check.js
// Prints one JSON line starting with RESTORE_CHECK (schema version and row
// counts, never row contents) for scripts/compliance/restore-drill.sh to read
// from the task log. Exit code 0 when the schema is the expected version, 1
// when it is not, 2 when the check could not run.
import '../load-env.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { databaseUrlFromEnv } from '../config/env.js';
import { latestMigration, runRestoreCheck } from './restore-check-report.js';

/** The -migrate image keeps the migrations under /opt/migrate; a checkout keeps them in prisma/. */
const MIGRATION_DIRS = [
  process.env.RESTORE_CHECK_MIGRATIONS_DIR,
  '/opt/migrate/prisma/migrations',
  resolve('prisma/migrations'),
].filter((d): d is string => Boolean(d));

const dir = MIGRATION_DIRS.find((d) => existsSync(d));
if (!dir) {
  console.error(`No migrations folder found (looked in ${MIGRATION_DIRS.join(', ')})`);
  process.exit(2);
}

const client = new pg.Client({ connectionString: databaseUrlFromEnv() });
try {
  await client.connect();
  const result = await runRestoreCheck(client, latestMigration(dir));
  process.stdout.write(`RESTORE_CHECK ${JSON.stringify(result)}\n`);
  process.exitCode = result.passed ? 0 : 1;
} catch (error) {
  console.error(
    `Restore check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
  );
  process.exitCode = 2;
} finally {
  await client.end().catch(() => {});
}
