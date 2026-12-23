/**
 * Which audit metadata keys leave the database (ADR 0057). The audit shipper
 * copies each audit row to the log stream, and the log stream has its own
 * readers and retention, so only these keys are copied. Free text (`reason`,
 * `q`) and hashes of what someone typed stay in the database. Any action or key
 * not listed is dropped, and the line says so with `metaDropped: true`.
 *
 * A new audit action needs an entry here; `audit-meta.spec.ts` finds every place
 * that writes an audit row and fails until its action has one.
 */
const EXACT: Record<string, readonly string[]> = {
  'sensitive_interests.read': ['purpose', 'count'],
  'role.granted': ['role', 'via'],
  'role.revoked': ['role', 'via'],
  'payouts.trust_granted': ['via'],
  'payouts.trust_revoked': ['via'],
  // Who was found, never what was typed.
  'admin.user_lookup': ['kind', 'matched'],
  'admin.event_evidence_read': [],
  'admin.recap_viewed': ['eventId'],
  'recap.removed_by_host': ['eventId', 'via'],
  // The new owner is the row's subject.
  'community.owner_assigned': ['communityId', 'via'],
  // `venues` is a count. The contact address is never in the audit row.
  'vendor.created': ['venues', 'checkMethod'],
  'vendor.contact_changed': ['checkMethod', 'cleared'],
  'vendor.status_changed': ['from', 'to'],
  // A refund settled by hand from the CLI; `reason` is free text and stays.
  'payments.refund_settled': ['via', 'paidBy', 'eventId', 'amountCents'],
  'policy.accepted': ['document', 'version'],
  'user.deleted': [],
  'user.rejected_underage': [],
  'tag.approved': [],
  'tag.rejected': [],
};

/** Families of actions named with a variable suffix, such as `moderation.${kind}`. */
const PREFIX: Record<string, readonly string[]> = {
  // Not `reason` (free text), nor `suspendedUserId` and `stillSuspendedUserId`,
  // which name a second person: those stay in the database.
  'moderation.': ['reportId', 'confirmAbuse'],
  'data_export.': ['exportId', 'format'],
};

/** The keys copied for an action, or null if the action is not listed. */
export function allowedKeys(action: string): readonly string[] | null {
  if (Object.hasOwn(EXACT, action)) return EXACT[action]!;
  for (const [prefix, keys] of Object.entries(PREFIX)) {
    if (action.startsWith(prefix)) return keys;
  }
  return null;
}

/** Every listed action, prefixes ending in a dot (for the coverage test). */
export const LISTED_ACTIONS: readonly string[] = [...Object.keys(EXACT), ...Object.keys(PREFIX)];

export function auditMeta(
  action: string,
  metadata: unknown,
): { meta: Record<string, unknown>; metaDropped: boolean } {
  const source =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>)
      : {};
  const keys = allowedKeys(action);
  const meta: Record<string, unknown> = {};
  // An unlisted action is flagged even with no metadata, so it gets noticed.
  let metaDropped = keys === null;
  for (const [key, value] of Object.entries(source)) {
    if (keys?.includes(key)) meta[key] = value;
    else metaDropped = true;
  }
  return { meta, metaDropped };
}
