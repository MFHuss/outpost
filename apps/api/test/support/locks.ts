// Lock-race tests: wait until the other side really waits on the lock, rather
// than for a fixed time (E026). On a slow run a fixed pause can end before the
// request reaches its transaction, and the test then passes without testing.

/** Anything with Prisma's raw query: the client or a transaction. */
interface Raw {
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
}

/** The database backend a transaction runs on, to name it as the lock holder. */
export async function backendPid(tx: Raw): Promise<number> {
  const rows = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  return rows[0]!.pid;
}

/**
 * Resolves once some other connection is blocked by `holder` (pg_blocking_pids),
 * and fails if none is within `ms`: the code under test no longer takes the lock.
 */
export async function waitUntilBlockedBy(db: Raw, holder: number, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    const rows = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE ${holder}::int = ANY(pg_blocking_pids(pid))`;
    if (rows[0]!.n > 0) return;
    if (Date.now() > deadline) {
      throw new Error(`nothing waited on the lock held by backend ${holder} within ${ms} ms`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}
