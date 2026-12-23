import { Module } from '@nestjs/common';
import { RecapsCoreModule } from '../recaps/recaps.module.js';
import { Logger, LoggerModule } from 'nestjs-pino';
import { ConfigModule } from '../config/config.module.js';
import { pinoHttpOptions, SecurityEventsModule } from '../common/logging.js';
import { ExportBuilder } from '../data-rights/export-builder.js';
import { createExportStorage, EXPORT_STORAGE } from '../data-rights/export-storage.js';
import { ENV, loadEnv, type Env } from '../config/env.js';
import { EventsModule } from '../events/events.module.js';
import { PrivatePlacesModule } from '../events/private-place.js';
import { EMAIL_SENDER, FileEmailSender, SesEmailSender } from '../notifications/email.js';
import { ExpoPushSender, PUSH_SENDER } from '../notifications/push.js';
import { createModerator, IMAGE_MODERATOR, MediaModeration } from '../media/moderation.js';
import { CDN_INVALIDATOR, createCdnInvalidator, MediaPurger } from '../media/purge.js';
import { SocialGraphModule } from '../social/social.module.js';
import { Housekeeping } from './housekeeping.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { PlatformModule } from '../platform/platform.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  EventBridgeScheduleSync,
  JobPoller,
  JobRunner,
  NoopScheduleSync,
  SCHEDULE_SYNC,
} from './jobs-runtime.js';
import { Notifier } from './notifier.js';
import { Dispatcher } from './dispatcher.js';
import {
  CognitoIdentityAdmin,
  IDENTITY_ADMIN,
  IdentityRemoval,
  LocalIdentityAdmin,
} from './identity-admin.js';
import { OutboxRelay } from './outbox-relay.js';
import { AUDIT_SINK, AuditShipper, PinoAuditSink } from './audit-shipper.js';
import { InProcessPublisher, PUBLISHER, SqsPublisher } from './publisher.js';
import { workerBackends } from './backends.js';
import { PaymentsCoreModule } from '../payments/payments-core.module.js';
import { WebhookProcessor } from '../payments/webhooks.js';
import { PaymentNotices } from '../payments/notices.js';
import { PaymentWebhooks } from '../payments/payment-webhooks.js';
import { PaymentsWorker } from '../payments/payments-worker.js';
import { Reconciliation } from '../payments/reconciliation.js';
import { TransferSweeper } from '../payments/transfer-sweeper.js';
import { VendorsCoreModule } from '../vendors/vendors-core.module.js';
import { VendorSweeper } from '../vendors/vendor-sweeper.js';
import { VendorsWorker } from '../vendors/vendors-worker.js';

const env = loadEnv();
// Human-readable logs on a developer machine; JSON everywhere else (CloudWatch).
const prettyLogs = env.APP_ENV === 'local' && process.env.NODE_ENV !== 'production';

export function queueUrls(env: Env) {
  return {
    identity: env.SQS_QUEUE_URL_IDENTITY,
    notifications: env.SQS_QUEUE_URL_NOTIFICATIONS,
    platform: env.SQS_QUEUE_URL_PLATFORM,
    vendors: env.SQS_QUEUE_URL_VENDORS,
    payments: env.SQS_QUEUE_URL_PAYMENTS,
  };
}

/**
 * True when scheduled jobs are triggered by EventBridge Scheduler rather than only
 * the poller. Throws outside APP_ENV=local when it isn't configured (T08).
 */
export function usesEventBridge(env: Env): boolean {
  return workerBackends(env).schedule === 'eventbridge';
}

/**
 * True when the worker talks to real SQS queues rather than dispatching in
 * process. Throws outside APP_ENV=local when they aren't configured (T08).
 */
export function usesSqs(env: Env): boolean {
  return workerBackends(env).publisher === 'sqs';
}

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRoot({
      pinoHttp: pinoHttpOptions(env, prettyLogs),
    }),
    PrismaModule,
    OutboxModule,
    PlatformModule,
    NotificationsModule,
    SocialGraphModule,
    EventsModule,
    PrivatePlacesModule,
    PaymentsCoreModule,
    VendorsCoreModule,
    RecapsCoreModule,
    // The data export emits `data.exported` (ADR 0051); global once imported.
    SecurityEventsModule,
  ],
  providers: [
    Housekeeping,
    ExportBuilder,
    { provide: EXPORT_STORAGE, inject: [ENV], useFactory: (env: Env) => createExportStorage(env) },
    VendorsWorker,
    VendorSweeper,
    WebhookProcessor,
    PaymentWebhooks,
    PaymentsWorker,
    Reconciliation,
    TransferSweeper,
    PaymentNotices,
    MediaModeration,
    MediaPurger,
    {
      provide: CDN_INVALIDATOR,
      inject: [ENV],
      useFactory: (env: Env) => createCdnInvalidator(env),
    },
    { provide: IMAGE_MODERATOR, inject: [ENV], useFactory: (env: Env) => createModerator(env) },
    {
      provide: PUSH_SENDER,
      inject: [PrismaService, ENV, Logger],
      useFactory: (prisma: PrismaService, env: Env, logger: Logger) =>
        new ExpoPushSender(prisma, env.EXPO_ACCESS_TOKEN, (m) => logger.warn(m)),
    },
    Dispatcher,
    IdentityRemoval,
    OutboxRelay,
    AuditShipper,
    { provide: AUDIT_SINK, useClass: PinoAuditSink },
    Notifier,
    JobRunner,
    JobPoller,
    {
      provide: EMAIL_SENDER,
      inject: [ENV, Logger],
      useFactory: (env: Env, logger: Logger) =>
        workerBackends(env).email === 'ses'
          ? new SesEmailSender(env.AWS_REGION, env.EMAIL_FROM!)
          : new FileEmailSender('.mail', (m) => logger.log(m)),
    },
    {
      provide: SCHEDULE_SYNC,
      inject: [ENV, PrismaService],
      useFactory: (env: Env, prisma: PrismaService) =>
        usesEventBridge(env)
          ? new EventBridgeScheduleSync(
              env.AWS_REGION,
              {
                groupName: env.SCHEDULER_GROUP_NAME!,
                roleArn: env.SCHEDULER_ROLE_ARN!,
                queueArn: env.SQS_QUEUE_ARN_PLATFORM!,
              },
              prisma,
            )
          : new NoopScheduleSync(),
    },
    {
      provide: IDENTITY_ADMIN,
      inject: [ENV, Logger],
      useFactory: (env: Env, logger: Logger) =>
        env.AUTH_MODE === 'cognito'
          ? new CognitoIdentityAdmin(env.AWS_REGION, env.COGNITO_USER_POOL_ID!)
          : new LocalIdentityAdmin(logger),
    },
    {
      provide: PUBLISHER,
      inject: [ENV, Dispatcher],
      useFactory: (env: Env, dispatcher: Dispatcher) =>
        usesSqs(env)
          ? new SqsPublisher(env.AWS_REGION, queueUrls(env))
          : new InProcessPublisher(dispatcher),
    },
  ],
})
export class WorkerModule {}
