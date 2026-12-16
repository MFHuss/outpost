import {
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { t, type MessageKey } from '@outpost/i18n';
import { ENV, type Env } from '../config/env.js';
import { Prisma, type User } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import {
  DOWNLOAD_LINK_SECONDS,
  EXPORT_STORAGE,
  type ExportFormat,
  type ExportStorage,
} from './export-storage.js';
import {
  effectiveStatus,
  exportAvailability,
  exportState,
  nextAllowedAt,
  type ExportRow,
  type ExportView,
  type Unavailable,
} from './export-state.js';
import { notIncludedNotes } from './export-content.js';
import { SECTIONS } from './export-html.js';

export interface DataExportState {
  available: boolean;
  /** Why not, when `available` is false. */
  unavailableReason: Unavailable | null;
  /** Private places on events the person hosts; 0 when encryption is off (hides the tick box). */
  privateAddressCount: number;
  nextAllowedAt: string | null;
  export: ExportView | null;
  /** What the file holds and leaves out, in the file's own words (the screen shows these). */
  contents: { sections: string[]; notIncluded: string[] };
}

/**
 * The file's section headings, for the screen. Private interests is only a pointer to
 * Settings (it is listed under notIncluded), and notIncluded is shown on its own.
 */
const SCREEN_SECTIONS = SECTIONS.filter((s) => s !== 'privateInterests' && s !== 'notIncluded');

/**
 * `includeAddresses` is what the newest copy was asked with; with no copy yet it is true,
 * because the address note is the person's own choice, made with the tick box on the screen.
 */
export function exportContents(includeAddresses = true): DataExportState['contents'] {
  return {
    sections: SCREEN_SECTIONS.map((s) => t(`dataExport.sections.${s}` as MessageKey)),
    notIncluded: notIncludedNotes(includeAddresses),
  };
}

/** Rows read to work out the state: enough for a day's requests and the newest copy. */
const ROWS = 10;

/** Audit rows hold ids and the format only (ADR 0051). */
export function exportAudit(
  action: 'requested' | 'ready' | 'failed' | 'downloaded' | 'deleted',
  userId: string,
  exportId: string,
  opts: { actor?: boolean; format?: ExportFormat } = {},
) {
  return {
    actorId: opts.actor ? userId : null,
    action: `data_export.${action}`,
    subjectType: 'user',
    subjectId: userId,
    metadata: { exportId, ...(opts.format && { format: opts.format }) },
  };
}

/**
 * Screen 9.10's API (ADR 0051). Every route acts on the caller's own newest copy;
 * none takes an export id. The API never builds or deletes files: the worker does,
 * through `platform.data_export_build` and `platform.data_export_purge`.
 */
@Injectable()
export class DataExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    @Inject(ENV) private readonly env: Env,
    @Inject(EXPORT_STORAGE) private readonly storage: ExportStorage,
  ) {}

  private requireAvailable() {
    const a = exportAvailability(this.env);
    if (!a.available) throw new ServiceUnavailableException({ code: a.code });
    return a;
  }

  private rows(db: Tx | PrismaService, userId: string): Promise<ExportRow[]> {
    return db.dataExport.findMany({
      where: { userId },
      orderBy: { requestedAt: 'desc' },
      take: ROWS,
    });
  }

  async state(user: User): Promise<DataExportState> {
    const now = new Date();
    const a = exportAvailability(this.env);
    const rows = await this.rows(this.prisma, user.id);
    const privateAddressCount = this.env.FIELD_ENCRYPTION
      ? await this.prisma.eventPrivatePlace.count({ where: { event: { hostUserId: user.id } } })
      : 0;
    const shown = exportState(rows[0], now);
    return {
      available: a.available,
      unavailableReason: a.available ? null : a.code,
      privateAddressCount,
      nextAllowedAt: nextAllowedAt(rows, now)?.toISOString() ?? null,
      export: shown,
      // The list matches the copy on screen: the address note shows when it left them out.
      contents: exportContents(shown?.includeAddresses ?? true),
    };
  }

  /** POST: queues a build, or returns the one already being made (`created: false`). */
  async request(
    user: User,
    includeAddresses: boolean,
  ): Promise<{ created: boolean; state: DataExportState }> {
    this.requireAvailable();
    if (includeAddresses && !this.env.FIELD_ENCRYPTION) {
      throw new ServiceUnavailableException({ code: 'feature_unavailable' });
    }
    let created = false;
    try {
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        // Both this and account deletion lock the user row first (ADR 0051).
        const [locked] = await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM users WHERE id = ${user.id}::uuid FOR NO KEY UPDATE`;
        refuseInactive(locked?.status);
        const rows = await this.rows(tx, user.id);

        // A build stuck for over an hour has failed; its files, if any, go.
        const stale = rows.filter(
          (r) =>
            (r.status === 'queued' || r.status === 'building') &&
            effectiveStatus(r, now) === 'failed',
        );
        if (stale.length) {
          await tx.dataExport.updateMany({
            where: { id: { in: stale.map((r) => r.id) }, status: { in: ['queued', 'building'] } },
            data: { status: 'failed', endedAt: now },
          });
          await this.purge(
            tx,
            user.id,
            stale.map((r) => r.id),
          );
          await tx.auditLogEntry.createMany({
            data: stale.map((r) => exportAudit('failed', user.id, r.id)),
          });
          for (const r of stale) r.status = 'failed';
        }

        // One being made already: return it unchanged.
        if (rows.some((r) => r.status === 'queued' || r.status === 'building')) return;

        // The daily limit, checked before the old copy is touched.
        const next = nextAllowedAt(rows, now);
        if (next) {
          throw new HttpException(
            { code: 'export_too_soon', nextAllowedAt: next.toISOString() },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        // A new copy replaces the old one.
        const old = rows.filter((r) => r.status === 'ready');
        if (old.length) {
          await tx.dataExport.updateMany({
            where: { id: { in: old.map((r) => r.id) }, status: 'ready' },
            data: { status: 'deleted', endedAt: now },
          });
          await this.purge(
            tx,
            user.id,
            old.map((r) => r.id),
          );
        }

        const row = await tx.dataExport.create({ data: { userId: user.id, includeAddresses } });
        await this.outbox.add(
          tx,
          'platform.data_export_build',
          { type: 'data_export', id: row.id },
          { exportId: row.id },
        );
        await tx.auditLogEntry.create({
          data: exportAudit('requested', user.id, row.id, { actor: true }),
        });
        created = true;
      });
    } catch (error) {
      // Two requests at once: the other one queued the build (data_exports_one_active_per_user).
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'))
        throw error;
      created = false;
    }
    return { created, state: await this.state(user) };
  }

  /** A link to one of the files of the person's ready copy, valid for a minute. */
  async download(user: User, format: ExportFormat): Promise<{ url: string; expiresAt: string }> {
    this.requireAvailable();
    const now = new Date();
    const row = (await this.rows(this.prisma, user.id))[0];
    const status = row ? effectiveStatus(row, now) : null;
    if (!row || status === 'queued' || status === 'building' || status === 'failed') {
      throw new ConflictException({ code: 'export_not_ready' });
    }
    if (status !== 'ready') throw new GoneException({ code: 'export_expired' });
    const counted = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.dataExport.updateMany({
        where: { id: row.id, userId: user.id, status: 'ready', expiresAt: { gt: now } },
        data: { downloads: { increment: 1 } },
      });
      if (count) {
        await tx.auditLogEntry.create({
          data: exportAudit('downloaded', user.id, row.id, { actor: true, format }),
        });
      }
      return count;
    });
    if (!counted) throw new GoneException({ code: 'export_expired' });
    const url = await this.storage.presign(
      row.id,
      format,
      (row.readyAt ?? row.requestedAt).toISOString().slice(0, 10),
    );
    return { url, expiresAt: new Date(Date.now() + DOWNLOAD_LINK_SECONDS * 1000).toISOString() };
  }

  /** Deletes the ready copy now. Nothing to delete is fine; a copy being made can't be. */
  async remove(user: User): Promise<void> {
    const now = new Date();
    const row = (await this.rows(this.prisma, user.id))[0];
    if (!row) return;
    const status = effectiveStatus(row, now);
    if (status === 'queued' || status === 'building') {
      throw new ConflictException({ code: 'export_not_ready' });
    }
    if (row.status !== 'ready') return;
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.dataExport.updateMany({
        where: { id: row.id, userId: user.id, status: 'ready' },
        data: { status: 'deleted', endedAt: now },
      });
      if (!count) return;
      await this.purge(tx, user.id, [row.id]);
      await tx.auditLogEntry.create({
        data: exportAudit('deleted', user.id, row.id, { actor: true }),
      });
    });
  }

  private purge(tx: Tx, userId: string, exportIds: string[]) {
    return this.outbox.add(
      tx,
      'platform.data_export_purge',
      { type: 'user', id: userId },
      { exportIds },
    );
  }
}

/** The same refusal AuthGuard gives an account that is no longer active. */
export function refuseInactive(status: string | undefined): void {
  if (status === 'active') return;
  if (status === 'suspended') throw new ForbiddenException({ code: 'account_suspended' });
  if (status === 'pending_onboarding')
    throw new ForbiddenException({ code: 'onboarding_required' });
  throw new UnauthorizedException({ code: 'account_deleted' });
}
