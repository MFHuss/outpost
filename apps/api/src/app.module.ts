import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { loadEnv } from './config/env.js';
import { HealthController } from './health.controller.js';
import { IdentityModule } from './identity/identity.module.js';
import { CommunitiesModule } from './communities/communities.module.js';
import { EventsModule } from './events/events.module.js';
import { HomeModule } from './home/home.js';
import { MediaModule } from './media/media.js';
import { ModerationModule } from './moderation/moderation.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { PeopleModule } from './social/people.module.js';
import { SocialGraphModule } from './social/social.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OutboxModule } from './outbox/outbox.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { TaxonomyModule } from './taxonomy/taxonomy.js';
import { VenuesModule } from './venues/venues.js';
import { PrismaModule } from './prisma/prisma.module.js';

const env = loadEnv();
// Human-readable logs on a developer machine; JSON everywhere else (CloudWatch).
const prettyLogs = env.APP_ENV === 'local' && process.env.NODE_ENV !== 'production';

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: env.LOG_LEVEL,
        // Tokens and cookies never reach the logs.
        redact: ['req.headers.authorization', 'req.headers.cookie'],
        transport: prettyLogs ? { target: 'pino-pretty' } : undefined,
        autoLogging: { ignore: (req) => req.url === '/health' },
      },
    }),
    // Per-IP defaults; tighter limits are set per route.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    PrismaModule,
    OutboxModule,
    AuthModule.register(env),
    IdentityModule,
    PlatformModule,
    TaxonomyModule,
    VenuesModule,
    SocialGraphModule,
    MediaModule,
    EventsModule,
    NotificationsModule,
    PeopleModule,
    CommunitiesModule,
    PrivacyModule,
    HomeModule,
    ModerationModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
