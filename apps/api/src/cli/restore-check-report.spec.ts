import { readdirSync, readFileSync } from 'node:fs';
import {
  latestMigration,
  migrationState,
  RESTORE_CHECK_TABLES,
  runRestoreCheck,
  type MigrationRow,
  type Queryable,
} from './restore-check-report.js';

const done = (name: string): MigrationRow => ({ name, finished: true, rolledBack: false });

/** Answers the migrations query from `migrations` and every count with 7 (or fails for `unreadable`). */
function fakeDb(migrations: MigrationRow[], unreadable?: string): Queryable & { sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    escapeIdentifier: (name) => `"${name}"`,
    async query<R>(text: string) {
      sql.push(text);
      if (text.includes('_prisma_migrations')) return { rows: migrations as R[] };
      if (unreadable && text.includes(`"${unreadable}"`)) throw new Error('permission denied');
      return { rows: [{ n: '7' }] as R[] };
    },
  };
}

describe('restore check (SOC-APP-10)', () => {
  it('finds the newest migration in the repository', () => {
    const newest = readdirSync('prisma/migrations')
      .filter((n) => /^\d{14}_/.test(n))
      .sort()
      .at(-1);
    expect(latestMigration('prisma/migrations')).toBe(newest);
  });

  it('counts only tables that exist in the schema', () => {
    const schema = readFileSync('prisma/schema.prisma', 'utf8');
    for (const table of RESTORE_CHECK_TABLES) expect(schema).toContain(`@@map("${table}")`);
  });

  it('passes at the expected migration; the publishable summary carries no numbers about the data', async () => {
    const db = fakeDb([done('20261201000000_a'), done('20261212130000_b')]);
    const { summary, counts } = await runRestoreCheck(db, '20261212130000_b');
    expect(summary).toEqual({
      expectedMigration: '20261212130000_b',
      appliedMigration: '20261212130000_b',
      unfinishedMigrations: 0,
      schemaMatches: true,
      tablesChecked: RESTORE_CHECK_TABLES.length,
      tablesReadable: RESTORE_CHECK_TABLES.length,
      passed: true,
    });
    expect(JSON.stringify(summary)).not.toContain('7');
    expect(counts).toEqual(Object.fromEntries(RESTORE_CHECK_TABLES.map((t) => [t, 7])));
    for (const q of db.sql) expect(q.trim()).toMatch(/^SELECT (migration_name|count\(\*\))/);
  });

  it('fails when the copy is behind, a migration never finished, or a table cannot be read', async () => {
    const behind = await runRestoreCheck(fakeDb([done('20261201000000_a')]), '20261212130000_b');
    expect(behind.summary.passed).toBe(false);
    const failed = await runRestoreCheck(
      fakeDb([
        done('20261201000000_a'),
        { name: '20261212130000_b', finished: false, rolledBack: false },
      ]),
      '20261201000000_a',
    );
    expect(failed.summary.passed).toBe(false);
    const unreadable = await runRestoreCheck(
      fakeDb([done('20261212130000_b')], 'events'),
      '20261212130000_b',
    );
    expect(unreadable.summary.tablesReadable).toBe(RESTORE_CHECK_TABLES.length - 1);
    expect(unreadable.summary.passed).toBe(false);
    expect((await runRestoreCheck(fakeDb([]), null)).summary.passed).toBe(false);
  });

  it('accepts a migration that was rolled back and later applied again', () => {
    expect(
      migrationState([
        done('20261201000000_a'),
        { name: '20261212130000_b', finished: false, rolledBack: true },
        { name: '20261212130000_b', finished: true, rolledBack: false },
      ]),
    ).toEqual({ appliedMigration: '20261212130000_b', unfinishedMigrations: 0 });
  });

  it('still counts a rolled-back migration that was never applied again', () => {
    expect(
      migrationState([
        done('20261201000000_a'),
        { name: '20261212130000_b', finished: true, rolledBack: true },
      ]),
    ).toEqual({ appliedMigration: '20261201000000_a', unfinishedMigrations: 1 });
  });
});
