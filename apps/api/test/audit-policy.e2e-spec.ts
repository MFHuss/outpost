// Audit log integrity (ADR 0057) and policy acceptance (ADR 0052), against a
// real Postgres. Runs a second time in CI as the DML-only `outpost_app` role.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PinoLogger } from 'nestjs-pino';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { backendPid, waitUntilBlockedBy } from './support/locks.js';
import type { PolicyVersion } from '@outpost/validation';

process.env.APP_ENV = 'local';
process.env.AUTH_MODE = 'local';
process.env.LOCAL_AUTH_SECRET ??= 'e2e-secret-that-is-at-least-32-characters';
process.env.DATABASE_URL ??= 'postgresql://outpost:outpost@localhost:5434/outpost';
process.env.LOG_LEVEL = 'error';

const { AppModule } = await import('../src/app.module.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { POLICY_REGISTRY } = await import('../src/identity/policies.service.js');
const { AUDIT_BATCH_SIZE, AUDIT_STALE_MS, AuditShipper, PinoAuditSink } =
  await import('../src/worker/audit-shipper.js');
type AuditLine = import('../src/worker/audit-shipper.js').AuditLine;
type AuditSink = import('../src/worker/audit-shipper.js').AuditSink;
type Env = import('../src/config/env.js').Env;

/** A fake registry the tests publish into; empty, like the real one, until they do. */
const registry: { terms: PolicyVersion[]; privacy_notice: PolicyVersion[] } = {
  terms: [],
  privacy_notice: [],
};
const v1: PolicyVersion = { version: '2027-01-15', sha256: '1'.repeat(64), summary: '' };
const v2: PolicyVersion = {
  version: '2027-06-01',
  sha256: '2'.repeat(64),
  summary: 'We added a section on refunds for paid events.',
};

describe('Audit integrity and policy acceptance (e2e)', () => {
  let app: INestApplication;
  let prisma: InstanceType<typeof PrismaService>;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(POLICY_REGISTRY)
      .useValue(registry)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    registry.terms = [];
    registry.privacy_notice = [];
    await app.close();
  });

  async function signIn() {
    const res = await request(server())
      .post('/local-auth/token')
      .send({ email: `${randomUUID()}@example.com` })
      .expect(200);
    const auth = { authorization: `Bearer ${res.body.idToken as string}` };
    const me = await request(server()).get('/v1/me').set(auth).expect(200);
    return { auth, id: me.body.id as string };
  }

  // ---------------------------------------------------------------------------
  // Audit log integrity
  // ---------------------------------------------------------------------------

  const warnings: unknown[] = [];
  const logger = {
    setContext: () => undefined,
    error: () => undefined,
    warn: (...args: unknown[]) => warnings.push(args),
  } as unknown as PinoLogger;
  const env = { APP_ENV: 'local', LOG_LEVEL: 'info' } as Env;

  function collectingSink(lines: AuditLine[]): AuditSink {
    return { enabled: () => true, write: (line) => void lines.push(line) };
  }

  function shipper(sink: AuditSink) {
    return new AuditShipper(prisma, sink, logger, env);
  }

  /** Ships until a batch comes back short, so the queue holds nothing older. */
  async function drain(s: InstanceType<typeof AuditShipper>) {
    while ((await s.shipBatch()) === AUDIT_BATCH_SIZE);
  }

  async function auditRow(action = 'user.deleted') {
    return prisma.auditLogEntry.create({
      data: { action, subjectType: 'test', subjectId: randomUUID(), metadata: {} },
    });
  }

  const queued = async (ids: string[]) =>
    prisma.auditLogUnshipped.count({ where: { auditId: { in: ids } } });

  it('has the truncate and queue triggers', async () => {
    const rows = await prisma.$queryRaw<{ tgname: string }[]>`
      SELECT tgname FROM pg_trigger WHERE tgname IN (
        'audit_log_no_truncate', 'ledger_transactions_no_truncate',
        'ledger_entries_no_truncate', 'audit_log_queue_shipping')`;
    expect(rows.map((r) => r.tgname).sort()).toEqual([
      'audit_log_no_truncate',
      'audit_log_queue_shipping',
      'ledger_entries_no_truncate',
      'ledger_transactions_no_truncate',
    ]);
  });

  it.each([
    ['audit_log', ''],
    ['ledger_entries', ''],
    // Referenced by ledger_entries, so only CASCADE gets as far as the trigger.
    ['ledger_transactions', ' CASCADE'],
  ])('refuses TRUNCATE on %s', async (table, cascade) => {
    // In a transaction that is always rolled back, so a broken trigger can't empty the table.
    const outcome = await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`TRUNCATE "${table}"${cascade}`);
        throw new Error('TRUNCATE went through');
      })
      .catch((error: unknown) => String(error));
    // The trigger as the owner; a permission error as outpost_app (no TRUNCATE right).
    expect(outcome).toMatch(/append-only|permission denied/);
  });

  it('ships one line per audit row and empties the queue', async () => {
    const rows = [await auditRow(), await auditRow('moderation.warn'), await auditRow()];
    const ids = rows.map((r) => r.id);
    expect(await queued(ids)).toBe(3);

    const lines: AuditLine[] = [];
    await drain(shipper(collectingSink(lines)));

    const mine = lines.filter((l) => ids.includes(l.auditId));
    expect(mine.map((l) => l.auditId).sort()).toEqual([...ids].sort());
    expect(mine.find((l) => l.auditId === rows[1]!.id)).toMatchObject({
      event: 'audit',
      action: 'moderation.warn',
      subjectType: 'test',
      meta: {},
    });
    expect(await queued(ids)).toBe(0);
  });

  it('leaves the rows queued when the sink throws', async () => {
    await drain(shipper(collectingSink([])));
    const row = await auditRow();
    const failing: AuditSink = {
      enabled: () => true,
      write: () => {
        throw new Error('log stream down');
      },
    };
    await expect(shipper(failing).shipBatch()).rejects.toThrow('log stream down');
    expect(await queued([row.id])).toBe(1);

    const lines: AuditLine[] = [];
    await drain(shipper(collectingSink(lines)));
    expect(lines.map((l) => l.auditId)).toContain(row.id);
    expect(await queued([row.id])).toBe(0);
  });

  it('never sends a row twice when two shippers run at once', async () => {
    await drain(shipper(collectingSink([])));
    const ids: string[] = [];
    for (let i = 0; i < AUDIT_BATCH_SIZE + 30; i += 1) ids.push((await auditRow()).id);

    const lines: AuditLine[] = [];
    const a = shipper(collectingSink(lines));
    const b = shipper(collectingSink(lines));
    await Promise.all([drain(a), drain(b), drain(a), drain(b)]);
    await drain(a);

    const sent = lines.map((l) => l.auditId);
    expect(new Set(sent).size).toBe(sent.length);
    expect(sent.filter((id) => ids.includes(id)).length).toBe(ids.length);
    expect(await queued(ids)).toBe(0);
  });

  it('ships rows from before the queue existed (the migration backfill)', async () => {
    const at = new Date('2026-10-02T15:00:00Z');
    const row = await prisma.auditLogEntry.create({
      data: { action: 'user.deleted', subjectType: 'test', subjectId: randomUUID(), at },
    });
    // As if written before the migration: not queued yet.
    await prisma.auditLogUnshipped.delete({ where: { auditId: row.id } });
    const migration = readFileSync(
      new URL('../prisma/migrations/20261222090000_audit_integrity/migration.sql', import.meta.url),
      'utf8',
    );
    const backfill = migration.slice(migration.lastIndexOf('INSERT INTO "audit_log_unshipped"'));
    // The whole table is queued, so it is rolled back.
    let queuedAt: Date | undefined;
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(backfill);
        queuedAt = (await tx.auditLogUnshipped.findUnique({ where: { auditId: row.id } }))
          ?.queuedAt;
        throw new Error('roll back');
      })
      .catch((error: Error) => expect(error.message).toBe('roll back'));
    // Its own time, so a batch reads the oldest rows without sorting the backlog.
    expect(queuedAt).toEqual(at);
  });

  it('does not warn about old rows while the backlog is going out', async () => {
    await drain(shipper(collectingSink([])));
    await prisma.auditLogEntry.createMany({
      data: Array.from({ length: 2 * AUDIT_BATCH_SIZE + 50 }, () => ({
        action: 'user.deleted',
        subjectType: 'test-backlog',
        subjectId: randomUUID(),
      })),
    });
    await prisma.$executeRaw`UPDATE audit_log_unshipped SET queued_at = '2026-10-02T15:00:00Z'`;
    const s = shipper(collectingSink([]));
    const now = Date.now();
    const before = warnings.length;
    expect(await s.tick(now)).toBe(AUDIT_BATCH_SIZE);
    expect(warnings.length).toBe(before);
    // Still not done after the stale interval: that is worth a warning.
    expect(await s.tick(now + AUDIT_STALE_MS + 1_000)).toBe(AUDIT_BATCH_SIZE);
    expect(warnings.length).toBe(before + 1);
    await drain(s);
  });

  it('does not warn about rows another worker is shipping', async () => {
    await drain(shipper(collectingSink([])));
    const row = await auditRow();
    await prisma.$executeRaw`
      UPDATE audit_log_unshipped SET queued_at = '2026-10-02T15:00:00Z'
      WHERE audit_id = ${row.id}::uuid`;
    const s = shipper(collectingSink([]));
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT audit_id FROM audit_log_unshipped WHERE audit_id = ${row.id}::uuid FOR UPDATE`;
      expect(await s.warnIfStale()).toBe(false);
    });
    expect(await s.warnIfStale()).toBe(true);
    await drain(s);
  });

  it('warns about rows waiting too long, at most once per interval', async () => {
    const row = await auditRow();
    await prisma.auditLogUnshipped.update({
      where: { auditId: row.id },
      data: { queuedAt: new Date(Date.now() - AUDIT_STALE_MS - 60_000) },
    });
    const s = shipper(collectingSink([]));
    const now = Date.now();
    expect(await s.warnIfStale(now)).toBe(true);
    expect(await s.warnIfStale(now + 1_000)).toBe(false);
    await drain(s);
    expect(await s.warnIfStale(now + AUDIT_STALE_MS + 1_000)).toBe(false);
  });

  it('does not run, or delete anything, when info lines would be thrown away', async () => {
    const quiet = new PinoAuditSink(logger, { ...env, LOG_LEVEL: 'error' } as Env);
    expect(quiet.enabled()).toBe(false);
    const row = await auditRow();
    expect(shipper(quiet).start()).toBe(false);
    expect(await queued([row.id])).toBe(1);
    await drain(shipper(collectingSink([])));
  });

  // ---------------------------------------------------------------------------
  // Policy acceptance: dormant while nothing is published
  // ---------------------------------------------------------------------------

  describe('with nothing published', () => {
    it('asks nobody, stores nothing and locks nobody out', async () => {
      const a = await signIn();
      const me = await request(server()).get('/v1/me').set(a.auth).expect(200);
      expect(me.body.policies).toEqual([]);

      // Sign-up works with no list, as every existing client sends it.
      await request(server())
        .post('/v1/onboarding/date-of-birth')
        .set(a.auth)
        .send({ dateOfBirth: '1994-07-08' })
        .expect(200, { status: 'active' });
      // A list naming versions that don't exist is ignored, not refused.
      const b = await signIn();
      await request(server())
        .post('/v1/onboarding/date-of-birth')
        .set(b.auth)
        .send({
          dateOfBirth: '1990-01-02',
          acceptedPolicies: [{ document: 'terms', version: '2027-01-15' }],
        })
        .expect(200, { status: 'active' });

      // Everything an active person does still works.
      await request(server())
        .put('/v1/me/profile')
        .set(a.auth)
        .send({ displayName: 'Amara', username: `u${randomUUID().slice(0, 8)}` })
        .expect(200);
      await request(server()).get('/v1/me/settings').set(a.auth).expect(200);
      const after = await request(server()).get('/v1/me').set(a.auth).expect(200);
      expect(after.body).toMatchObject({ status: 'active', policies: [] });

      await request(server())
        .get('/v1/me/policies')
        .set(a.auth)
        .expect(200, { current: [], history: [] });
      await request(server())
        .post('/v1/me/policies')
        .set(a.auth)
        .send({ accept: [{ document: 'terms', version: '2027-01-15' }] })
        .expect(409, { code: 'policy_changed' });

      expect(await prisma.policyAcceptance.count({ where: { userId: { in: [a.id, b.id] } } })).toBe(
        0,
      );
      expect(
        await prisma.auditLogEntry.count({
          where: { action: 'policy.accepted', subjectId: { in: [a.id, b.id] } },
        }),
      ).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // Policy acceptance once something is published
  // ---------------------------------------------------------------------------

  describe('once a version is published', () => {
    beforeAll(() => {
      registry.terms = [v1];
      registry.privacy_notice = [v1];
    });

    const both = [
      { document: 'terms', version: v1.version },
      { document: 'privacy_notice', version: v1.version },
    ];

    it('refuses sign-up with a missing or stale list, and stores nothing', async () => {
      const a = await signIn();
      for (const acceptedPolicies of [
        undefined,
        [],
        [{ document: 'terms', version: v1.version }],
        [
          { document: 'terms', version: '2026-01-01' },
          { document: 'privacy_notice', version: v1.version },
        ],
      ]) {
        await request(server())
          .post('/v1/onboarding/date-of-birth')
          .set(a.auth)
          .send({ dateOfBirth: '1994-07-08', acceptedPolicies })
          .expect(409, { code: 'policy_changed' });
      }
      const user = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
      expect(user).toMatchObject({ dateOfBirth: null, status: 'pending_onboarding' });
      expect(await prisma.policyAcceptance.count({ where: { userId: a.id } })).toBe(0);
    });

    it('stores the versions, their hashes and audit rows on sign-up', async () => {
      const a = await signIn();
      const before = await request(server()).get('/v1/me').set(a.auth).expect(200);
      expect(before.body.policies).toEqual([
        { document: 'terms', version: v1.version, summary: '', acceptedVersion: null },
        { document: 'privacy_notice', version: v1.version, summary: '', acceptedVersion: null },
      ]);

      await request(server())
        .post('/v1/onboarding/date-of-birth')
        .set(a.auth)
        .send({ dateOfBirth: '1994-07-08', acceptedPolicies: both })
        .expect(200, { status: 'active' });

      const rows = await prisma.policyAcceptance.findMany({ where: { userId: a.id } });
      expect(rows.map((r) => [r.document, r.version, r.contentSha256]).sort()).toEqual([
        ['privacy_notice', v1.version, v1.sha256],
        ['terms', v1.version, v1.sha256],
      ]);
      const audits = await prisma.auditLogEntry.findMany({
        where: { action: 'policy.accepted', subjectId: a.id },
      });
      expect(
        audits
          .map((x) => x.metadata)
          .sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1)),
      ).toEqual([
        { document: 'privacy_notice', version: v1.version },
        { document: 'terms', version: v1.version },
      ]);
      const me = await request(server()).get('/v1/me').set(a.auth).expect(200);
      expect(me.body.policies.map((p: { acceptedVersion: string }) => p.acceptedVersion)).toEqual([
        v1.version,
        v1.version,
      ]);
    });

    it('asks again after a new version, and records the answer once', async () => {
      const a = await signIn();
      await request(server())
        .post('/v1/onboarding/date-of-birth')
        .set(a.auth)
        .send({ dateOfBirth: '1994-07-08', acceptedPolicies: both })
        .expect(200);

      registry.terms = [v1, v2];
      try {
        const me = await request(server()).get('/v1/me').set(a.auth).expect(200);
        expect(me.body.policies[0]).toEqual({
          document: 'terms',
          version: v2.version,
          summary: v2.summary,
          acceptedVersion: v1.version,
        });

        await request(server())
          .post('/v1/me/policies')
          .set(a.auth)
          .send({ accept: [{ document: 'terms', version: v1.version }] })
          .expect(409, { code: 'policy_changed' });

        for (let i = 0; i < 2; i += 1) {
          const res = await request(server())
            .post('/v1/me/policies')
            .set(a.auth)
            .send({ accept: [{ document: 'terms', version: v2.version }] })
            .expect(200);
          expect(res.body.current[0]).toMatchObject({
            version: v2.version,
            acceptedVersion: v2.version,
          });
          expect(res.body.history.map((h: { version: string }) => h.version)).toEqual([
            v2.version,
            v1.version,
            v1.version,
          ]);
        }
        expect(
          await prisma.auditLogEntry.count({
            where: { action: 'policy.accepted', subjectId: a.id },
          }),
        ).toBe(3);

        // Account deletion removes the records; the audit log keeps its rows.
        await request(server())
          .post('/v1/me/delete-account')
          .set(a.auth)
          .send({ confirm: true })
          .expect(204);
        expect(await prisma.policyAcceptance.count({ where: { userId: a.id } })).toBe(0);
        expect(
          await prisma.auditLogEntry.count({
            where: { action: 'policy.accepted', subjectId: a.id },
          }),
        ).toBe(3);
      } finally {
        registry.terms = [v1];
      }
    });

    describe('when the account is deleted at the same moment', () => {
      async function member() {
        const a = await signIn();
        await request(server())
          .post('/v1/onboarding/date-of-birth')
          .set(a.auth)
          .send({ dateOfBirth: '1994-07-08', acceptedPolicies: both })
          .expect(200);
        return a;
      }

      it('refuses an acceptance that waited for the deletion', async () => {
        const a = await member();
        await prisma.policyAcceptance.deleteMany({ where: { userId: a.id } });
        let accept: Promise<request.Response> | undefined;
        await prisma.$transaction(
          async (tx) => {
            await tx.user.update({ where: { id: a.id }, data: { status: 'deleted' } });
            const holder = await backendPid(tx);
            accept = request(server())
              .post('/v1/me/policies')
              .set(a.auth)
              .send({ accept: both })
              .then((r) => r);
            await waitUntilBlockedBy(prisma, holder);
          },
          { timeout: 30_000 },
        );
        const res = await accept!;
        expect(res.status).toBe(401);
        expect(res.body).toMatchObject({ code: 'account_deleted' });
        expect(await prisma.policyAcceptance.count({ where: { userId: a.id } })).toBe(0);
      });

      it('deletes an acceptance stored while the deletion waited', async () => {
        const a = await member();
        let deletion: Promise<request.Response> | undefined;
        await prisma.$transaction(
          async (tx) => {
            // What `accept` does, held open before its commit.
            await tx.$queryRaw`SELECT id FROM users WHERE id = ${a.id}::uuid FOR NO KEY UPDATE`;
            await tx.policyAcceptance.create({
              data: {
                userId: a.id,
                document: 'terms',
                version: v2.version,
                contentSha256: v2.sha256,
              },
            });
            const holder = await backendPid(tx);
            deletion = request(server())
              .post('/v1/me/delete-account')
              .set(a.auth)
              .send({ confirm: true })
              .then((r) => r);
            await waitUntilBlockedBy(prisma, holder);
          },
          { timeout: 30_000 },
        );
        expect((await deletion!).status).toBe(204);
        expect(await prisma.policyAcceptance.count({ where: { userId: a.id } })).toBe(0);
      });
    });

    it('stores nothing for someone under 18', async () => {
      const a = await signIn();
      await request(server())
        .post('/v1/onboarding/date-of-birth')
        .set(a.auth)
        .send({ dateOfBirth: '2012-03-14', acceptedPolicies: both })
        .expect(200, { status: 'not_yet' });
      expect(await prisma.policyAcceptance.count({ where: { userId: a.id } })).toBe(0);
      expect(
        await prisma.auditLogEntry.count({ where: { action: 'policy.accepted', subjectId: a.id } }),
      ).toBe(0);
    });
  });
});
