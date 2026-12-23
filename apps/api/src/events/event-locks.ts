import type { Tx } from '../prisma/prisma.service.js';

/**
 * Locks several event rows in one fixed order (by id) and returns their status
 * as it stands under the lock. Two transactions that each lock more than one
 * event (a host's account deletion and their suspension, say) then always wait
 * on each other in the same order and cannot deadlock.
 *
 * Callers read which events to act on before locking, so they must act only on
 * the statuses returned here: an event may have moved on in between (the
 * worker's `event_complete`, for example, which a cancel must not overwrite).
 *
 * Lock order across the codebase: event rows (by id), then the user row, then
 * vendor rows (by id), then vendor booking rows (by id) (ADR 0049). Account
 * deletion takes community rows (by id) after its event rows.
 */
export async function lockEvents(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const sorted = [...new Set(ids)].sort();
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id::text AS id, status::text AS status FROM events
    WHERE id = ANY(${sorted}::uuid[])
    ORDER BY id
    FOR UPDATE`;
  return new Map(rows.map((r) => [r.id, r.status]));
}
