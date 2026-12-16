import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ENV, loadEnv, type Env } from '../config/env.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AuthGuard } from './auth.guard.js';
import { LocalAuthController } from './local-auth.controller.js';
import { RefusedTokenLimiter, UserThrottlerGuard } from './throttle.js';
import { createTokenVerifier, TOKEN_VERIFIER } from './token-verifier.js';

@Module({})
export class AuthModule {
  static register(env: Env = loadEnv()): DynamicModule {
    return {
      module: AuthModule,
      imports: [IdentityModule],
      controllers: env.AUTH_MODE === 'local' ? [LocalAuthController] : [],
      providers: [
        { provide: TOKEN_VERIFIER, inject: [ENV], useFactory: createTokenVerifier },
        RefusedTokenLimiter,
        // Order matters: global guards run in registration order, and the
        // throttler keys on the user AuthGuard has just loaded (T01).
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: UserThrottlerGuard },
      ],
    };
  }
}
