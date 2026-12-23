import { Module, type OnModuleInit } from '@nestjs/common';
import { RecapsCoreModule, RecapsModule } from './recaps/recaps.module.js';
import { APP_FILTER, HttpAdapterHost } from '@nestjs/core';
import { FeatureOffFilter } from './common/feature-off.filter.js';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { configureClientAddress } from './common/client-address.js';
import { pinoHttpOptions, SecurityEventsModule } from './common/logging.js';
import { loadEnv } from './config/env.js';
import { VendorsModule } from './vendors/vendors.module.js';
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
import { PaymentsModule } from './payments/payments.module.js';
import { DataRightsModule } from './data-rights/data-export.controller.js';

const env = loadEnv();
// Who a request comes from, for limits and logs (ADR 0058). Set before any request.
configureClientAddress({ secret: env.VISITOR_ADDRESS_SECRET, environment: env.APP_ENV });
// Human-readable logs on a developer machine; JSON everywhere else (CloudWatch).
const prettyLogs = env.APP_ENV === 'local' && process.env.NODE_ENV !== 'production';

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRoot({
      // Levels, redaction and probe filtering are shared with the worker.
      pinoHttp: pinoHttpOptions(env, prettyLogs),
    }),
    SecurityEventsModule,
    // Per user (or per IP when signed out) defaults; tighter limits are set per
    // route. The guard is registered in AuthModule, after AuthGuard (T01).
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
    RecapsCoreModule,
    RecapsModule,
    ModerationModule,
    PaymentsModule,
    DataRightsModule,
    VendorsModule,
  ],
  controllers: [HealthController],
  // A 503 that means "switched off" is logged as a warning, not an error.
  providers: [{ provide: APP_FILTER, useClass: FeatureOffFilter }],
})
export class AppModule implements OnModuleInit {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  /**
   * Behind the ALB the socket address is the load balancer's. Trusting exactly
   * the configured number of proxy hops makes `req.ip` the caller's address,
   * read from X-Forwarded-For, without letting a client spoof it with extra
   * entries (security review T01, API-1). Set here rather than in main.ts so
   * every app built from this module, tests included, behaves the same.
   */
  onModuleInit() {
    const instance = this.adapterHost.httpAdapter?.getInstance() as
      { set?: (key: string, value: unknown) => void } | undefined;
    instance?.set?.('trust proxy', env.TRUST_PROXY_HOPS);
  }
}
