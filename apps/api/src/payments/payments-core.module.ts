import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { CardsService } from './cards.js';
import { PaidCommit } from './commit.js';
import { PaymentEngine } from './engine.js';
import { Ledger } from './ledger.js';
import { PaidEvents } from './paid-events.js';
import { PaymentJobs } from './payment-jobs.js';
import { Payouts } from './payouts.js';
import { Refunds } from './refunds.js';
import { Waitlist } from './waitlist.js';
import { createPaymentProvider } from './provider/registry.js';
import { PAYMENT_PROVIDER } from './provider/types.js';

/**
 * Payments pieces shared by the API and the worker (the events module calls
 * PaidCommit and PaidEvents). The provider is null when PAYMENTS_PROVIDER=none:
 * paid events are off and say so.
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
    PaymentJobs,
    PaymentEngine,
    CardsService,
    Waitlist,
    Refunds,
    Payouts,
    PaidCommit,
    PaidEvents,
  ],
  exports: [
    PAYMENT_PROVIDER,
    Ledger,
    PaymentJobs,
    PaymentEngine,
    CardsService,
    Waitlist,
    Refunds,
    Payouts,
    PaidCommit,
    PaidEvents,
  ],
})
export class PaymentsCoreModule {}
