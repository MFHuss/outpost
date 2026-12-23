import { Inject, Injectable } from '@nestjs/common';
import { ExportBuilder } from '../data-rights/export-builder.js';
import { SeriesMaterializer } from '../events/series-materializer.js';
import { MediaModeration } from '../media/moderation.js';
import { MediaPurger } from '../media/purge.js';
import type { Envelope, OutboxMessages, OutboxMessageType } from '../outbox/messages.js';
import { PaymentNotices } from '../payments/notices.js';
import { PaymentsWorker } from '../payments/payments-worker.js';
import { WebhookProcessor } from '../payments/webhooks.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorsWorker } from '../vendors/vendors-worker.js';
import { IdentityRemoval } from './identity-admin.js';
import { withMessage } from './message-context.js';
import { JobRunner, SCHEDULE_SYNC, type ScheduleSync } from './jobs-runtime.js';
import { Notifier } from './notifier.js';

type Handlers = { [T in OutboxMessageType]: (payload: OutboxMessages[T]) => Promise<unknown> };

/**
 * A claim not renewed for this long, never finished, is taken to belong to a
 * worker that died. It must be shorter than the queue's visibility timeout
 * (infra/modules/queues, 60 s): the first redelivery after a crash then takes
 * the message over, instead of finding the claim fresh and using up the
 * receives until the message lands in the dead-letter queue (B078). A worker
 * still on a message renews its claim every HEARTBEAT_SECONDS.
 */
export const CLAIM_TIMEOUT_SECONDS = 45;
/**
 * How often a running handler renews its claim. The SQS consumer keeps the
 * queue visibility of its whole batch on the same beat (SqsConsumer.runBatch).
 */
export const HEARTBEAT_SECONDS = 15;

/** Another worker is handling this message now; let the queue offer it again later. */
export class MessageInProgress extends Error {
  constructor(id: string) {
    super(`Message ${id} is being handled by another worker`);
  }
}

/**
 * Routes each message to its handler. SQS delivers at least once and the relay
 * may publish a row twice, so each message id is claimed once, atomically, in
 * processed_messages before its handler runs (security review WRK-3):
 * - done already: skipped;
 * - claimed by a worker still on it: an error, so the queue retries later;
 * - claimed, not renewed for CLAIM_TIMEOUT_SECONDS and never finished: taken over;
 * - the handler throws: the claim is released for the retry.
 * Inside the handler, notices are keyed per recipient on the message id
 * (notification_deliveries), so a retry tells nobody twice.
 */
@Injectable()
export class Dispatcher {
  private readonly handlers: Handlers;

  constructor(
    private readonly prisma: PrismaService,
    identity: IdentityRemoval,
    notifier: Notifier,
    jobs: JobRunner,
    @Inject(SCHEDULE_SYNC) scheduleSync: ScheduleSync,
    series: SeriesMaterializer,
    media: MediaModeration,
    purger: MediaPurger,
    webhooks: WebhookProcessor,
    payments: PaymentsWorker,
    paymentNotices: PaymentNotices,
    exportBuilder: ExportBuilder,
    vendors: VendorsWorker,
  ) {
    this.handlers = {
      ...vendors.handlers(),
      'identity.user_rejected_underage': (payload) => identity.remove('underage', payload),
      'notifications.participation_requested': ({ participationId }) =>
        notifier.participationRequested(participationId),
      'notifications.participation_decided': ({ participationId, approved }) =>
        notifier.participationDecided(participationId, approved),
      'notifications.participation_joined': ({ participationId }) =>
        notifier.participationJoined(participationId),
      'notifications.event_cancelled': ({ eventId }) => notifier.eventCancelled(eventId),
      'notifications.event_removed': (notice) => notifier.eventRemoved(notice),
      'notifications.event_changed': ({ eventId }) => notifier.eventChanged(eventId),
      'notifications.reminder': ({ eventId, when }) => notifier.reminder(eventId, when),
      'notifications.after_event': ({ eventId }) => notifier.afterEvent(eventId),
      'platform.schedule_sync': ({ jobId }) => scheduleSync.sync(jobId),
      'platform.job_due': ({ jobId }) => jobs.run(jobId),
      'platform.series_materialize': ({ seriesId }) => series.materialize(seriesId),
      'platform.media_moderate': ({ mediaId }) => media.moderate(mediaId),
      'platform.media_purge': ({ media: items }) => purger.purge(items),
      'platform.data_export_build': ({ exportId }) => exportBuilder.build(exportId),
      'platform.data_export_purge': ({ exportIds }) => exportBuilder.purge(exportIds),
      'notifications.data_export_ready': ({ exportId }) => notifier.dataExportReady(exportId),
      'identity.user_deleted': (payload) => identity.remove('deleted', payload),
      'notifications.person_saved': ({ saverId, savedId, friends }) =>
        notifier.personSaved(saverId, savedId, friends),
      'notifications.invited': ({ inviteId }) => notifier.invited(inviteId),
      'notifications.community_event': ({ eventId }) => notifier.communityEvent(eventId),
      'notifications.community_event_part': ({ eventId, origin, after }) =>
        notifier.communityEvent(eventId, { origin, after }),
      'notifications.community_requested': ({ communityId, userId }) =>
        notifier.communityRequested(communityId, userId),
      'notifications.community_approved': ({ communityId, userId }) =>
        notifier.communityApproved(communityId, userId),
      'notifications.report_filed': ({ reportId }) => notifier.reportFiled(reportId),
      'notifications.warning': ({ userId }) => notifier.warning(userId),
      'payments.webhook_received': ({ inboxId }) => webhooks.process(inboxId),
      'payments.job_due': ({ jobId }) => payments.jobDue(jobId),
      'payments.place_hold': ({ paymentId }) => payments.placeHold(paymentId),
      'payments.capture': ({ paymentId }) => payments.capture(paymentId),
      'payments.cancel': ({ paymentId }) => payments.cancel(paymentId),
      'payments.refund': ({ refundId }) => payments.refund(refundId),
      'payments.recover_transfer': ({ transferId }) => payments.recoverTransfer(transferId),
      'notifications.payment': ({ participationId, notice, checking, answers, refundId }) =>
        paymentNotices.send(participationId, notice, {
          checking: !!checking?.length,
          answers,
          refundId,
        }),
      'notifications.go_no_go': ({ eventId, happening, peopleIn }) =>
        notifier.goNoGo(eventId, happening, peopleIn),
      'notifications.recap_posted': ({ recapId }) => notifier.recapPosted(recapId),
      'notifications.recap_posted_part': ({ recapId, origin, after }) =>
        notifier.recapPosted(recapId, { origin, after }),
      'notifications.recap_removed': ({ recapId, reason }) =>
        notifier.recapRemoved(recapId, reason),
    };
  }

  /**
   * `heartbeat` runs with each renewal of the claim while the handler works;
   * the SQS consumer uses it to keep the message hidden for as long.
   */
  async dispatch(
    envelope: Envelope,
    opts: { heartbeat?: () => Promise<void> } = {},
  ): Promise<void> {
    const handler = this.handlers[envelope.type] as
      ((payload: unknown) => Promise<unknown>) | undefined;
    if (!handler) throw new Error(`No handler for message type ${envelope.type}`);
    const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO processed_messages (id, type, processed_at, done)
      VALUES (${envelope.id}::uuid, ${envelope.type}, now(), false)
      ON CONFLICT (id) DO UPDATE SET processed_at = now()
        WHERE processed_messages.done = false
          AND processed_messages.processed_at < now() - make_interval(secs => ${CLAIM_TIMEOUT_SECONDS})
      RETURNING id`;
    if (!claimed.length) {
      const row = await this.prisma.processedMessage.findUnique({ where: { id: envelope.id } });
      if (row?.done) return;
      throw new MessageInProgress(envelope.id);
    }
    const beat = setInterval(
      () => void this.renew(envelope.id, opts.heartbeat),
      HEARTBEAT_SECONDS * 1000,
    );
    try {
      await withMessage(envelope.id, () => handler(envelope.payload));
    } catch (error) {
      await this.prisma.processedMessage.deleteMany({ where: { id: envelope.id, done: false } });
      throw error;
    } finally {
      clearInterval(beat);
    }
    await this.prisma.processedMessage.update({
      where: { id: envelope.id },
      data: { done: true, processedAt: new Date() },
    });
  }

  /**
   * A failed renewal is left for the next beat. If renewals keep failing the
   * claim lapses and another worker may take the message over; handlers are
   * safe to run twice (the delivery keys above).
   */
  private async renew(id: string, heartbeat?: () => Promise<void>): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        UPDATE processed_messages SET processed_at = now() WHERE id = ${id}::uuid AND done = false`;
      await heartbeat?.();
    } catch {
      // Retried on the next beat.
    }
  }
}
