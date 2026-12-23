import { readFileSync } from 'node:fs';
import { t } from '@outpost/i18n';
import { loadEnv } from '../config/env.js';
import { exportContents } from './data-export.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { ACCOUNT_DELETION_COVERAGE } from '../identity/account.js';
import { COMPANIES, companiesFor } from './companies.js';
import { isTxTimeout } from './export-builder.js';
import {
  capped,
  IN_CHUNK,
  inChunks,
  notIncludedNotes,
  SECTION_ROW_LIMIT,
  SectionTooLarge,
} from './export-content.js';
import { coverageProblems, EXPORT_COVERAGE } from './export-coverage.js';
import { linkOrText, renderExportHtml } from './export-html.js';
import { S3ExportStorage, UnconfiguredExportStorage } from './export-storage.js';
import {
  EXPORT_COOLDOWN_MS,
  exportAvailability,
  exportState,
  nextAllowedAt,
  type ExportRow,
} from './export-state.js';

const H = 3_600_000;
const now = new Date('2026-12-17T18:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const row = (over: Partial<ExportRow>): ExportRow => ({
  id: '0193f0a0-0000-7000-8000-000000000001',
  status: 'ready',
  includeAddresses: false,
  requestedAt: ago(2 * H),
  readyAt: ago(2 * H),
  expiresAt: new Date(now.getTime() + 10 * H),
  endedAt: null,
  jsonBytes: 10,
  htmlBytes: 20,
  counts: { events: 1, people: 2, notifications: 3 },
  ...over,
});

describe('exportState', () => {
  it('shows a ready copy past its expiry as expired before housekeeping runs', () => {
    expect(exportState(row({ expiresAt: ago(1) }), now)?.status).toBe('expired');
    expect(exportState(row({}), now)?.status).toBe('ready');
  });
  it('shows a build stuck for an hour as failed, and a deleted copy as none', () => {
    expect(exportState(row({ status: 'building', requestedAt: ago(H) }), now)?.status).toBe(
      'failed',
    );
    expect(exportState(row({ status: 'queued', requestedAt: ago(H - 1000) }), now)?.status).toBe(
      'queued',
    );
    expect(exportState(row({ status: 'deleted' }), now)).toBeNull();
    expect(exportState(undefined, now)).toBeNull();
  });
});

describe('nextAllowedAt', () => {
  it('allows one copy a day: ready, expired and deleted copies all count', () => {
    for (const status of ['ready', 'expired', 'deleted'] as const) {
      const r = row({ status, requestedAt: ago(2 * H) });
      expect(nextAllowedAt([r], now)?.getTime()).toBe(r.requestedAt.getTime() + EXPORT_COOLDOWN_MS);
    }
    expect(nextAllowedAt([row({ requestedAt: ago(25 * H) })], now)).toBeNull();
  });
  it('lets a failed build be retried, up to three requests a day', () => {
    const failed = (h: number) => row({ status: 'failed', requestedAt: ago(h * H) });
    expect(nextAllowedAt([failed(1)], now)).toBeNull();
    expect(nextAllowedAt([failed(1), failed(2)], now)).toBeNull();
    expect(nextAllowedAt([failed(1), failed(2), failed(3)], now)?.getTime()).toBe(
      ago(3 * H).getTime() + EXPORT_COOLDOWN_MS,
    );
  });
});

describe('inChunks', () => {
  it('reads a list longer than one chunk in pieces, each id once, and joins every result', async () => {
    const ids = Array.from({ length: 2 * IN_CHUNK + 1 }, (_, i) => `id-${i}`);
    const sizes: number[] = [];
    const rows = await inChunks([...ids, ids[0]!, ids[IN_CHUNK]!], async (chunk) => {
      sizes.push(chunk.length);
      return chunk.map((id) => ({ id }));
    });
    expect(sizes).toEqual([IN_CHUNK, IN_CHUNK, 1]);
    expect(rows.map((r) => r.id)).toEqual(ids);
    expect(await inChunks([], async () => [1])).toEqual([]);
  });
});

describe('isTxTimeout', () => {
  // Prisma 7.10 messages for its two P2028 time limits (runtime/client.js).
  const p2028 = (message: string) =>
    new Prisma.PrismaClientKnownRequestError(`Transaction API error: ${message}`, {
      code: 'P2028',
      clientVersion: '7.10.1',
    });
  it('gives up on a read that ran past its time limit', () => {
    expect(
      isTxTimeout(
        p2028(
          'A query cannot be executed on an expired transaction. The timeout for this transaction was 30000 ms, however 30012 ms passed since the start of the transaction.',
        ),
      ),
    ).toBe(true);
  });
  it('retries when a transaction could not start in time (a short database stall)', () => {
    expect(isTxTimeout(p2028('Unable to start a transaction in the given time.'))).toBe(false);
    expect(isTxTimeout(new Error('expired transaction'))).toBe(false);
  });
});

describe('exportAvailability', () => {
  it('is off without a bucket, and off without a retention chosen by the owner', () => {
    expect(
      exportAvailability({ EXPORTS_BUCKET: undefined, DATA_EXPORT_RETENTION_HOURS: 48 }),
    ).toEqual({
      available: false,
      code: 'feature_unavailable',
    });
    expect(
      exportAvailability({ EXPORTS_BUCKET: 'b', DATA_EXPORT_RETENTION_HOURS: undefined }),
    ).toEqual({
      available: false,
      code: 'export_retention_unset',
    });
    // Switched off on purpose (both settings gone): the export's own code, logged at warn.
    expect(
      exportAvailability({ EXPORTS_BUCKET: undefined, DATA_EXPORT_RETENTION_HOURS: undefined }),
    ).toEqual({
      available: false,
      code: 'export_retention_unset',
    });
    expect(exportAvailability({ EXPORTS_BUCKET: 'b', DATA_EXPORT_RETENTION_HOURS: 5 })).toEqual({
      available: true,
      retentionHours: 5,
    });
  });
  it('has no default retention in the environment schema', () => {
    const env = loadEnv({
      APP_ENV: 'local',
      AUTH_MODE: 'local',
      LOCAL_AUTH_SECRET: 'x'.repeat(32),
      DATABASE_URL: 'postgresql://a:b@localhost/c',
      EXPORTS_BUCKET: 'outpost-exports',
    });
    expect(env.DATA_EXPORT_RETENTION_HOURS).toBeUndefined();
    expect(() =>
      loadEnv({
        APP_ENV: 'local',
        AUTH_MODE: 'local',
        LOCAL_AUTH_SECRET: 'x'.repeat(32),
        DATABASE_URL: 'postgresql://a:b@localhost/c',
        DATA_EXPORT_RETENTION_HOURS: '0',
      }),
    ).toThrow(/DATA_EXPORT_RETENTION_HOURS/);
  });
});

describe('export HTML', () => {
  it('escapes hostile names and leaves non-https links as text', () => {
    const html = renderExportHtml({
      generatedAt: now.toISOString(),
      profile: { displayName: '<script>alert(1)</script>', bio: '"><img src=x onerror=alert(1)>' },
      photos: [{ link: 'javascript:alert(1)' }, { link: 'https://cdn.example.com/a.jpg' }],
    });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://cdn.example.com/a.jpg"');
    expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
    expect(linkOrText('data:text/html,hi')).toBe('data:text/html,hi');
    expect(linkOrText('https://bad host')).not.toContain('<a');
  });
});

describe('contents shown on the screen', () => {
  it("uses the file's own section headings and not-included sentences", () => {
    const shown = exportContents();
    const fileNotes = notIncludedNotes(false);
    // The same sentences as the file, less the address note, which the tick box decides.
    expect(shown.notIncluded).toEqual(fileNotes.slice(0, -1));
    expect(fileNotes.at(-1)).toBe(t('dataExport.notIncluded.addresses'));
    expect(shown.sections).toContain(t('dataExport.sections.events'));
    // Private interests is only a pointer in the file, so the screen doesn't list it as held.
    expect(shown.sections).not.toContain(t('dataExport.sections.privateInterests'));
    expect(shown.sections).not.toContain(t('dataExport.sections.notIncluded'));
  });

  it('lists the address note exactly when the copy on screen left addresses out', () => {
    expect(exportContents(false).notIncluded).toEqual(notIncludedNotes(false));
    expect(exportContents(true).notIncluded).toEqual(notIncludedNotes(true));
    expect(exportContents(false).notIncluded).toContain(t('dataExport.notIncluded.addresses'));
    expect(exportContents(true).notIncluded).not.toContain(t('dataExport.notIncluded.addresses'));
  });
});

describe('download link', () => {
  it('asks for an attachment on the signed link itself', async () => {
    process.env.AWS_ACCESS_KEY_ID = 'test';
    process.env.AWS_SECRET_ACCESS_KEY = 'test';
    const storage = new S3ExportStorage('exports-test', {
      AWS_REGION: 'ca-central-1',
      S3_ENDPOINT: undefined,
    });
    const url = new URL(await storage.presign('abc', 'json', '2026-12-17'));
    expect(url.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="outpost-data-2026-12-17.json"',
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
  });
});

describe('section limit', () => {
  it('fails a section over 50,000 rows instead of sending a short file', () => {
    expect(() => capped('notifications', new Array(SECTION_ROW_LIMIT + 1).fill(0))).toThrow(
      SectionTooLarge,
    );
    expect(capped('notifications', new Array(SECTION_ROW_LIMIT).fill(0))).toHaveLength(
      SECTION_ROW_LIMIT,
    );
  });
});

describe('companies', () => {
  const base = loadEnv({
    APP_ENV: 'local',
    AUTH_MODE: 'local',
    LOCAL_AUTH_SECRET: 'x'.repeat(32),
    DATABASE_URL: 'postgresql://a:b@localhost/c',
  });
  it('lists none on a test system', () => {
    expect(companiesFor(base)).toBe('This is a test system. No outside company has your data.');
  });
  it('lists Stripe only when payments use it', () => {
    const list = companiesFor({ ...base, APP_ENV: 'staging', PAYMENTS_PROVIDER: 'stripe' });
    expect(Array.isArray(list) && list.map((c) => c.name)).toContain('Stripe');
    const without = companiesFor({ ...base, APP_ENV: 'staging', PAYMENTS_PROVIDER: 'none' });
    expect(Array.isArray(without) && without.map((c) => c.name)).not.toContain('Stripe');
  });
  it('lists Sentry only once error reports are on', () => {
    const names = (env: object) =>
      (companiesFor({ ...base, APP_ENV: 'staging', ...env }) as { name: string }[]).map(
        (c) => c.name,
      );
    expect(names({})).not.toContain('Sentry');
    expect(names({ SENTRY_DSN: 'https://key@o1.ingest.de.sentry.io/42' })).toContain('Sentry');
  });
  it('names only companies in the vendor register', () => {
    const register = readFileSync(
      new URL('../../../../docs/compliance/vendor-register.md', import.meta.url),
      'utf8',
    );
    for (const c of COMPANIES) {
      expect({ name: c.name, listed: register.includes(c.name.replace(/ \(.*\)$/, '')) }).toEqual({
        name: c.name,
        listed: true,
      });
    }
  });
});

describe('storage with no bucket', () => {
  it('refuses to delete, so a copy that still exists is never reported as gone', async () => {
    await expect(new UnconfiguredExportStorage().delete()).rejects.toThrow(/EXPORTS_BUCKET/);
  });
});

describe('coverage registry, tables left out whole', () => {
  const live = (table: string, extra: string[] = []) =>
    [
      ...(EXPORT_COVERAGE.withheldTables[table] ?? EXPORT_COVERAGE.notPersonal[table])!.columns,
      ...extra,
    ].map((column) => ({ table, column }));
  const about = (table: string, extra: string[] = []) =>
    coverageProblems(live(table, extra)).filter((p) => p.includes(` ${table}.`));

  it('accepts the columns that were decided on', () => {
    expect(about('tags')).toEqual([]);
    expect(about('outbox_messages')).toEqual([]);
  });

  it.each(['tags', 'notification_deliveries'])(
    'fails a new column in %s until someone decides',
    (table) => {
      const problems = about(table, ['person_email']);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`${table}.person_email`);
    },
  );
});

describe('coverage registry', () => {
  it('covers every table that account deletion touches', () => {
    const covered = new Set([
      ...Object.keys(EXPORT_COVERAGE.tables),
      ...Object.keys(EXPORT_COVERAGE.withheldTables),
      ...Object.keys(EXPORT_COVERAGE.notPersonal),
    ]);
    const tables = [
      ...ACCOUNT_DELETION_COVERAGE.cleared,
      ...Object.keys(ACCOUNT_DELETION_COVERAGE.retained),
    ].map((c) => c.split('.')[0]!);
    expect(tables.filter((t) => !covered.has(t))).toEqual([]);
  });
});
