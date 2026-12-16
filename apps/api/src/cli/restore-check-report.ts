import { readdirSync } from 'node:fs';

/**
 * The data check for the restore drill (SOC-APP-10, ADR 0042): is the restored
 * copy at the schema version this release expects, and does it hold data?
 * Counts only, never row contents.
 */

/** Main tables whose row counts go into the drill report. */
export const RESTORE_CHECK_TABLES = [
  'users',
  'profiles',
  'events',
  'participations',
  'communities',
  'community_members',
  'friendships',
  'notifications',
  'media',
  'reports',
  'payments',
  'ledger_entries',
  'audit_log',
] as const;

/** The smallest database surface the check needs (a `pg` Client fits). */
export interface Queryable {
  query<R>(sql: string, values?: unknown[]): Promise<{ rows: R[] }>;
  escapeIdentifier(name: string): string;
}

export interface RestoreCheckResult {
  expectedMigration: string | null;
  appliedMigration: string | null;
  /** Migrations that started but did not finish, or were rolled back. */
  unfinishedMigrations: number;
  schemaMatches: boolean;
  counts: Record<string, number>;
  passed: boolean;
}

/** Newest migration folder name (Prisma names them by timestamp, so they sort). */
export function latestMigration(dir: string): string | null {
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{14}_/.test(e.name))
    .map((e) => e.name)
    .sort();
  return names.at(-1) ?? null;
}

export async function runRestoreCheck(
  db: Queryable,
  expectedMigration: string | null,
): Promise<RestoreCheckResult> {
  const { rows: applied } = await db.query<{ name: string }>(
    `SELECT migration_name AS name FROM _prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY migration_name DESC LIMIT 1`,
  );
  const { rows: unfinished } = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM _prisma_migrations
      WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL`,
  );
  const counts: Record<string, number> = {};
  for (const table of RESTORE_CHECK_TABLES) {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${db.escapeIdentifier(table)}`,
    );
    counts[table] = Number(rows[0]?.n ?? 0);
  }
  const appliedMigration = applied[0]?.name ?? null;
  const unfinishedMigrations = Number(unfinished[0]?.n ?? 0);
  const schemaMatches =
    expectedMigration !== null &&
    appliedMigration === expectedMigration &&
    unfinishedMigrations === 0;
  return {
    expectedMigration,
    appliedMigration,
    unfinishedMigrations,
    schemaMatches,
    counts,
    passed: schemaMatches,
  };
}
