import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { Ledger } from './ledger.js';
import { createPaymentProvider } from './provider/registry.js';
import { PAYMENT_PROVIDER } from './provider/types.js';

/**
 * The provider and the ledger, shared by the API and the worker. The provider
 * is null when PAYMENTS_PROVIDER=none: paid events are off and say so.
 */
@Global()
@Module({
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      inject: [ENV],
      useFactory: (env: Env) => createPaymentProvider(env),
    },
    Ledger,
  ],
  exports: [PAYMENT_PROVIDER, Ledger],
})
export class PaymentsCoreModule {}
