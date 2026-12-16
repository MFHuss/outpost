// F014: the migrate task's sessions run with a lock timeout and a statement
// timeout, so a migration waiting on a busy table gives up instead of freezing
// it. prisma.config.ts puts them in the URL's `options`; this checks that
// Prisma's schema engine (the one `prisma migrate deploy` uses) passes them on.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';

const apiDir = fileURLToPath(new URL('..', import.meta.url));
const { MIGRATION_LOCK_TIMEOUT, MIGRATION_STATEMENT_TIMEOUT } = await import('../prisma.config.js');

describe('migrate session timeouts (F014)', () => {
  it('reach the database through the schema engine', () => {
    const sql = `DO $$ BEGIN
      IF current_setting('lock_timeout') <> '${MIGRATION_LOCK_TIMEOUT}'
         OR current_setting('statement_timeout') <> '${MIGRATION_STATEMENT_TIMEOUT}' THEN
        RAISE EXCEPTION 'migrate session timeouts not set: lock_timeout %, statement_timeout %',
          current_setting('lock_timeout'), current_setting('statement_timeout');
      END IF;
    END $$;`;
    // Throws, with the engine's error, if the check above raised.
    execFileSync(
      process.execPath,
      ['node_modules/prisma/build/index.js', 'db', 'execute', '--stdin'],
      { cwd: apiDir, input: sql, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] },
    );
  });
});
