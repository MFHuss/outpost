import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { SECURITY_EVENTS, SecurityEvents } from '../common/logging.js';
import { ENV, type Env } from '../config/env.js';
import { PrivatePlaces } from '../events/private-place.js';
import { Prisma } from '../generated/prisma/client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { exportAudit } from './data-export.service.js';
import { readExport, SectionTooLarge, withAddresses } from './export-content.js';
import { renderExportHtml } from './export-html.js';
import { exportAvailability } from './export-state.js';
import { EXPORT_STORAGE, type ExportStorage } from './export-storage.js';

/**
 * A build gives up by throwing at this point, so it ends inside the queue's 60 s
 * visibility timeout and the retry starts clean (spec 2.5).
 */
export const BUILD_GIVE_UP_MS = 45_000;
const READ_TIMEOUT_MS = 30_000;

/**
 * The read transaction ran past its time limit. Retrying would take as long, so the
 * build fails. Prisma uses P2028 for every transaction-manager error, including
 * "Unable to start a transaction in the given time." (maxWait: the pool or the
 * database was briefly stuck), which must be retried. In Prisma 7.10.1 only the
 * ran-too-long case says "expired transaction" (`runtime/client.js`); there is no
 * separate code or field. UNVERIFIED for other Prisma versions: the message text
 * is not a documented contract, so recheck it when upgrading Prisma. If it changes,
 * this returns false and a build that ran too long is retried until it goes stale.
 */
export function isTxTimeout(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2028' &&
    error.message.includes('expired transaction')
  );
}

export class BuildTimedOut extends Error {
  constructor() {
    super(`Data export build gave up after ${BUILD_GIVE_UP_MS / 1000} s`);
  }
}

/**
 * Builds and deletes the files of data exports (ADR 0051). Worker only: the API
 * never builds a file. Safe to run twice for one message:
 * - the claim only takes a row that is queued or building, under an hour old,
 *   for an active account; a late message on a failed or gone row writes nothing
 *   and deletes whatever an earlier try left;
 * - the finish only moves a row from building to ready; if the row is gone (the
 *   account was deleted meanwhile) the files just written are deleted.
 * Nothing personal is logged: ids, sizes, counts and times only.
 */
@Injectable()
export class ExportBuilder {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
    @Inject(EXPORT_STORAGE) private readonly storage: ExportStorage,
    private readonly privatePlaces: PrivatePlaces,
    private readonly outbox: OutboxService,
    private readonly securityEvents: SecurityEvents,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext(ExportBuilder.name);
  }

  async build(exportId: string): Promise<void> {
    const started = Date.now();
    const claimed = await this.prisma.$queryRaw<{ user_id: string; include_addresses: boolean }[]>`
      UPDATE data_exports d SET status = 'building'
      FROM users u
      WHERE d.id = ${exportId}::uuid
        AND d.status IN ('queued', 'building')
        AND d.requested_at > now() - interval '1 hour'
        AND u.id = d.user_id AND u.status = 'active'
      RETURNING d.user_id::text AS user_id, d.include_addresses`;
    const claim = claimed[0];
    if (!claim) {
      const row = await this.prisma.dataExport.findUnique({
        where: { id: exportId },
        select: { status: true },
      });
      if (row?.status === 'ready') return;
      // Failed, ended or gone: nothing may be left behind for it.
      await this.storage.delete(exportId);
      return;
    }
    const userId = claim.user_id;
    const availability = exportAvailability(this.env);
    if (!availability.available) {
      // Turned off since the request: the copy can't be made or kept.
      await this.fail(exportId, userId);
      return;
    }

    try {
      await this.makeAndFinish(exportId, userId, claim.include_addresses, availability, started);
    } catch (error) {
      // Retrying cannot help a build that is too big or too slow: SQS would run it
      // five more times and the person would see "building" for an hour. Mark it
      // failed now, so they see it and can ask again.
      if (!(
        error instanceof BuildTimedOut ||
        error instanceof SectionTooLarge ||
        isTxTimeout(error)
      ))
        throw error;
      this.logger.error(
        {
          exportId,
          ms: Date.now() - started,
          reason: error instanceof Error ? error.name : 'unknown',
        },
        'Data export gave up',
      );
      await this.fail(exportId, userId);
    }
  }

  private async makeAndFinish(
    exportId: string,
    userId: string,
    includeAddresses: boolean,
    availability: { available: true; retentionHours: number },
    started: number,
  ): Promise<void> {
    const check = () => {
      if (Date.now() - started > BUILD_GIVE_UP_MS) throw new BuildTimedOut();
    };
    const now = new Date();
    const data = await this.prisma.$transaction(
      (tx) =>
        readExport(tx, userId, {
          includeAddresses,
          env: this.env,
          now,
        }),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: READ_TIMEOUT_MS },
    );
    check();
    // Decrypted only after the read transaction ends, and only for the person's own
    // hosted events (the worker may decrypt `event_private_place`).
    if (data.addresses.length) {
      const found: { index: number; address: string }[] = [];
      for (const a of data.addresses) {
        const address = await this.privatePlaces.address(a.eventId);
        if (address) found.push({ index: a.index, address });
      }
      withAddresses(data.doc, found);
    }
    const json = JSON.stringify(data.doc, null, 2);
    const html = renderExportHtml(data.doc);
    check();
    await this.storage.put(exportId, { json, html }, now.toISOString().slice(0, 10));
    check();

    const retentionMs = availability.retentionHours * 3_600_000;
    const finished = await this.prisma.$transaction(async (tx) => {
      const ready = new Date();
      const { count } = await tx.dataExport.updateMany({
        where: { id: exportId, status: 'building' },
        data: {
          status: 'ready',
          readyAt: ready,
          expiresAt: new Date(ready.getTime() + retentionMs),
          jsonBytes: Buffer.byteLength(json),
          htmlBytes: Buffer.byteLength(html),
          counts: data.counts,
        },
      });
      if (!count) return false;
      await this.outbox.add(
        tx,
        'notifications.data_export_ready',
        { type: 'data_export', id: exportId },
        { exportId },
      );
      await tx.auditLogEntry.create({ data: exportAudit('ready', userId, exportId) });
      return true;
    });
    if (!finished) {
      // The row went while the files were written (account deleted, or failed by
      // housekeeping): delete them.
      await this.storage.delete(exportId);
      return;
    }
    this.securityEvents.emit(SECURITY_EVENTS.dataExported, { userId });
    this.logger.info(
      {
        exportId,
        ms: Date.now() - started,
        events: data.counts.events,
        people: data.counts.people,
        notifications: data.counts.notifications,
        jsonBytes: Buffer.byteLength(json),
      },
      'Data export built',
    );
  }

  /** Deletes the files of exports whose rows ended. Missing files are fine. */
  async purge(exportIds: string[]): Promise<void> {
    for (const id of exportIds) await this.storage.delete(id);
  }

  private async fail(exportId: string, userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.dataExport.updateMany({
        where: { id: exportId, status: { in: ['queued', 'building'] } },
        data: { status: 'failed', endedAt: new Date() },
      });
      if (count) await tx.auditLogEntry.create({ data: exportAudit('failed', userId, exportId) });
    });
    await this.storage.delete(exportId);
  }
}
