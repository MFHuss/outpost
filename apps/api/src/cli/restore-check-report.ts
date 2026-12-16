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

/**
 * What the drill report may publish: the schema version and whether the
 * tables could be read. No numbers about the data; those are in `counts`,
 * which goes only to the task's own log (see restore-check.ts).
 */
export interface RestoreCheckSummary {
  expectedMigration: string | null;
  appliedMigration: string | null;
  /** Migrations with no successful run (failed, or rolled back and not applied again). */
  unfinishedMigrations: number;
  schemaMatches: boolean;
  tablesChecked: number;
  tablesReadable: number;
  passed: boolean;
}

export interface RestoreCheckResult {
  summary: RestoreCheckSummary;
  /** Row count per table, or null when the table could not be read. Never published. */
  counts: Record<string, number | null>;
}

/** One row of `_prisma_migrations`, reduced to what the check needs. */
export interface MigrationRow {
  name: string;
  finished: boolean;
  rolledBack: boolean;
}

/**
 * The newest successfully applied migration, and how many migrations have no
 * successful run. Prisma keeps every attempt: a migration that failed, was
 * marked rolled back (`migrate resolve --rolled-back`) and was then applied
 * again has an old rolled-back row and a new finished one. Only a migration
 * with no finished, not rolled back row at all counts as unfinished.
 */
export function migrationState(rows: MigrationRow[]): {
  appliedMigration: string | null;
  unfinishedMigrations: number;
} {
  const ok = (r: MigrationRow) => r.finished && !r.rolledBack;
  const applied = new Set(rows.filter(ok).map((r) => r.name));
  const unfinished = new Set(rows.filter((r) => !applied.has(r.name)).map((r) => r.name));
  return {
    appliedMigration: [...applied].sort().at(-1) ?? null,
    unfinishedMigrations: unfinished.size,
  };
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
  const { rows } = await db.query<MigrationRow>(
    `SELECT migration_name AS name, finished_at IS NOT NULL AS finished,
            rolled_back_at IS NOT NULL AS "rolledBack"
       FROM _prisma_migrations`,
  );
  const { appliedMigration, unfinishedMigrations } = migrationState(rows);
  const counts: Record<string, number | null> = {};
  for (const table of RESTORE_CHECK_TABLES) {
    try {
      const { rows: n } = await db.query<{ n: string }>(
        `SELECT count(*) AS n FROM ${db.escapeIdentifier(table)}`,
      );
      counts[table] = Number(n[0]?.n ?? 0);
    } catch {
      counts[table] = null;
    }
  }
  const tablesReadable = Object.values(counts).filter((n) => n !== null).length;
  const schemaMatches =
    expectedMigration !== null &&
    appliedMigration === expectedMigration &&
    unfinishedMigrations === 0;
  return {
    summary: {
      expectedMigration,
      appliedMigration,
      unfinishedMigrations,
      schemaMatches,
      tablesChecked: RESTORE_CHECK_TABLES.length,
      tablesReadable,
      passed: schemaMatches && tablesReadable === RESTORE_CHECK_TABLES.length,
    },
    counts,
  };
}
