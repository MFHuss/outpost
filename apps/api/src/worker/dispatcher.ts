import { Inject, Injectable } from '@nestjs/common';
import { SeriesMaterializer } from '../events/series-materializer.js';
import { MediaModeration } from '../media/moderation.js';
import { MediaPurger } from '../media/purge.js';
import type { Envelope, OutboxMessages, OutboxMessageType } from '../outbox/messages.js';
import { WebhookProcessor } from '../payments/webhooks.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { IDENTITY_ADMIN, type IdentityAdmin } from './identity-admin.js';
import { JobRunner, SCHEDULE_SYNC, type ScheduleSync } from './jobs-runtime.js';
import { Notifier } from './notifier.js';

type Handlers = { [T in OutboxMessageType]: (payload: OutboxMessages[T]) => Promise<unknown> };

/**
 * Routes each message to its handler. SQS delivers at least once and the relay
 * may publish a row twice, so a message id that was already handled is skipped
 * (processed_messages). Handlers are also safe to repeat on their own.
 */
@Injectable()
export class Dispatcher {
  private readonly handlers: Handlers;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(IDENTITY_ADMIN) identityAdmin: IdentityAdmin,
    notifier: Notifier,
    jobs: JobRunner,
    @Inject(SCHEDULE_SYNC) scheduleSync: ScheduleSync,
    series: SeriesMaterializer,
    media: MediaModeration,
    purger: MediaPurger,
    webhooks: WebhookProcessor,
  ) {
    this.handlers = {
      'identity.user_rejected_underage': ({ cognitoUsername }) =>
        identityAdmin.deleteUser(cognitoUsername),
      'notifications.participation_requested': ({ participationId }) =>
        notifier.participationRequested(participationId),
      'notifications.participation_decided': ({ participationId, approved }) =>
        notifier.participationDecided(participationId, approved),
      'notifications.participation_joined': ({ participationId }) =>
        notifier.participationJoined(participationId),
      'notifications.event_cancelled': ({ eventId }) => notifier.eventCancelled(eventId),
      'notifications.event_changed': ({ eventId }) => notifier.eventChanged(eventId),
      'platform.schedule_sync': ({ jobId }) => scheduleSync.sync(jobId),
      'platform.job_due': ({ jobId }) => jobs.run(jobId),
      'platform.series_materialize': ({ seriesId }) => series.materialize(seriesId),
      'platform.media_moderate': ({ mediaId }) => media.moderate(mediaId),
      'platform.media_purge': ({ media: items }) => purger.purge(items),
      'identity.user_deleted': ({ cognitoUsername }) => identityAdmin.deleteUser(cognitoUsername),
      'notifications.person_saved': ({ saverId, savedId, friends }) =>
        notifier.personSaved(saverId, savedId, friends),
      'notifications.invited': ({ inviteId }) => notifier.invited(inviteId),
      'notifications.community_event': ({ eventId }) => notifier.communityEvent(eventId),
      'notifications.community_requested': ({ communityId, userId }) =>
        notifier.communityRequested(communityId, userId),
      'notifications.community_approved': ({ communityId, userId }) =>
        notifier.communityApproved(communityId, userId),
      'notifications.report_filed': ({ reportId }) => notifier.reportFiled(reportId),
      'notifications.warning': ({ userId }) => notifier.warning(userId),
      'payments.webhook_received': ({ inboxId }) => webhooks.process(inboxId),
    };
  }

  async dispatch(envelope: Envelope): Promise<void> {
    const handler = this.handlers[envelope.type] as
      ((payload: unknown) => Promise<unknown>) | undefined;
    if (!handler) throw new Error(`No handler for message type ${envelope.type}`);
    const seen = await this.prisma.processedMessage.findUnique({ where: { id: envelope.id } });
    if (seen) return;
    await handler(envelope.payload);
    await this.prisma.processedMessage.createMany({
      data: [{ id: envelope.id, type: envelope.type }],
      skipDuplicates: true,
    });
  }
}
