import { Global, Module } from '@nestjs/common';
import { VendorBookings } from './vendor-bookings.js';
import { VendorJobs } from './vendor-jobs.js';
import { VendorLinks } from './vendor-links.js';

/**
 * Venue-request pieces shared by the API and the worker (ADR 0049). Global, like
 * PaymentsCoreModule, so events, payments, moderation and accounts can call the
 * hooks. Imports nothing from events or payments.
 */
@Global()
@Module({
  providers: [VendorBookings, VendorLinks, VendorJobs],
  exports: [VendorBookings, VendorLinks, VendorJobs],
})
export class VendorsCoreModule {}
