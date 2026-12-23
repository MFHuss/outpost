import { Module } from '@nestjs/common';
import { VendorAdminService } from './vendor-admin.service.js';
import { VendorsCoreModule } from './vendors-core.module.js';
import {
  VendorAdminController,
  VenueBookingController,
  VenueLinksController,
} from './venue-booking.controller.js';

/** API routes for venue requests (ADR 0049). The shared pieces are in VendorsCoreModule. */
@Module({
  imports: [VendorsCoreModule],
  controllers: [VenueBookingController, VenueLinksController, VendorAdminController],
  providers: [VendorAdminService],
})
export class VendorsModule {}
