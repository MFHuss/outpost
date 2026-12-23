import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { auditWrites } from '../../test/support/audit-writes.js';
import { allowedKeys, auditMeta, LISTED_ACTIONS } from './audit-meta.js';
import { toAuditLine } from './audit-shipper.js';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const path = join(dir, d.name);
    if (d.isDirectory()) return d.name === 'generated' ? [] : sourceFiles(path);
    return d.name.endsWith('.ts') && !d.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('audit metadata allow-list (ADR 0057)', () => {
  it('never copies free text', () => {
    const moderation = auditMeta('moderation.remove_content', {
      reportId: 'r1',
      reason: 'Hateful imagery on the cover.',
    });
    expect(moderation).toEqual({ meta: { reportId: 'r1' }, metaDropped: true });

    const lookup = auditMeta('admin.user_lookup', { kind: 'username', q: 'sam', matched: ['u1'] });
    expect(lookup.meta).toEqual({ kind: 'username', matched: ['u1'] });
    expect(JSON.stringify(lookup)).not.toContain('sam');

    const refund = auditMeta('payments.refund_settled', {
      via: 'cli',
      reason: 'Paid by e-transfer',
    });
    expect(refund.meta).toEqual({ via: 'cli' });
  });

  it('drops everything for an action it does not know, and says so', () => {
    expect(auditMeta('something.new', { secret: 'x' })).toEqual({ meta: {}, metaDropped: true });
    expect(auditMeta('something.new', {})).toEqual({ meta: {}, metaDropped: true });
  });

  it('copies listed keys without flagging anything', () => {
    expect(auditMeta('policy.accepted', { document: 'terms', version: '2027-01-15' })).toEqual({
      meta: { document: 'terms', version: '2027-01-15' },
      metaDropped: false,
    });
    expect(auditMeta('user.deleted', {})).toEqual({ meta: {}, metaDropped: false });
  });

  it('builds the log line', () => {
    const line = toAuditLine({
      id: 'a1',
      actor_id: null,
      action: 'moderation.warn',
      subject_type: 'user',
      subject_id: 'u1',
      metadata: { reportId: null, reason: 'Rude in the comments' },
      at: new Date('2026-12-16T10:00:00Z'),
    });
    expect(line).toEqual({
      event: 'audit',
      auditId: 'a1',
      at: '2026-12-16T10:00:00.000Z',
      action: 'moderation.warn',
      actorId: null,
      subjectType: 'user',
      subjectId: 'u1',
      meta: { reportId: null },
      metaDropped: true,
    });
  });

  it('lists every audit action written in apps/api/src', () => {
    const files = sourceFiles(SRC).map((f) => [f, readFileSync(f, 'utf8')] as const);
    const { actions, problems } = auditWrites(new Map(files));
    // A write the scan can't read is a failure, not a gap.
    expect(problems).toEqual([]);
    expect([...actions].filter((a) => allowedKeys(a) === null)).toEqual([]);
    // Nothing listed that no code writes any more.
    expect(LISTED_ACTIONS.filter((a) => !actions.has(a))).toEqual([]);
  });

  it('finds actions behind helpers, and reports a write it cannot read', () => {
    const scan = (text: string) => auditWrites(new Map([['a.ts', text]]));
    const helper = scan(`
      class A {
        private audit(tx, action: string) {
          return tx.auditLogEntry.create({ data: { action } });
        }
        go(tx) { return this.audit(tx, 'vendor.renamed'); }
      }
      function row(kind) { return { action: \`export.\${kind}\` }; }
      tx.auditLogEntry.createMany({ data: ids.map((id) => row(id)) });
      tx.auditLogEntry.create({ data: { action: ok ? 'tag.kept' : 'tag.dropped' } });
    `);
    expect(helper.problems).toEqual([]);
    expect([...helper.actions].sort()).toEqual([
      'export.',
      'tag.dropped',
      'tag.kept',
      'vendor.renamed',
    ]);
    expect(scan('tx.auditLogEntry.create({ data: { action: name } });').problems).toHaveLength(1);
    expect(scan('const log = tx.auditLogEntry;').problems).toHaveLength(1);
    expect(scan('sql`INSERT INTO audit_log (id) VALUES (1)`').problems).toHaveLength(1);
  });
});
