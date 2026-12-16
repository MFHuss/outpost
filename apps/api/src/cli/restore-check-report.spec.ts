import { readdirSync, readFileSync } from 'node:fs';
import {
  latestMigration,
  RESTORE_CHECK_TABLES,
  runRestoreCheck,
  type Queryable,
} from './restore-check-report.js';

/** Answers the check's three kinds of query from fixed values. */
function fakeDb(applied: string | null, unfinished = 0): Queryable & { sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    escapeIdentifier: (name) => `"${name}"`,
    async query<R>(text: string) {
      sql.push(text);
      if (text.includes('ORDER BY migration_name')) {
        return { rows: (applied ? [{ name: applied }] : []) as R[] };
      }
      if (text.includes('_prisma_migrations')) return { rows: [{ n: String(unfinished) }] as R[] };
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

  it('passes when the copy is at the expected migration, with counts and no row contents', async () => {
    const db = fakeDb('20261212130000_event_chat_link');
    const result = await runRestoreCheck(db, '20261212130000_event_chat_link');
    expect(result.passed).toBe(true);
    expect(result.counts).toEqual(Object.fromEntries(RESTORE_CHECK_TABLES.map((t) => [t, 7])));
    for (const q of db.sql) expect(q).toMatch(/^SELECT (migration_name|count\(\*\))/);
  });

  it('fails when the copy is behind, or a migration did not finish', async () => {
    expect((await runRestoreCheck(fakeDb('20261201000000_old'), '20261212130000_x')).passed).toBe(
      false,
    );
    expect((await runRestoreCheck(fakeDb('20261212130000_x', 1), '20261212130000_x')).passed).toBe(
      false,
    );
    expect((await runRestoreCheck(fakeDb(null), null)).passed).toBe(false);
  });
});
