import type {
  BookingRef,
  ConnectorDeps,
  HoldRequest,
  HoldResult,
  VendorConnector,
  VenueNotice,
} from './types.js';

/** A person at the venue answers by email link. Every step is an email. */
export class ManualConnector implements VendorConnector {
  readonly key = 'manual' as const;
  readonly capabilities = {
    availability: false,
    holds: 'by_person' as const,
    webhooks: false,
    cancel: true,
  };

  constructor(private readonly deps: ConnectorDeps) {}

  async placeHold(req: HoldRequest): Promise<HoldResult> {
    await this.deps.sendRequest(req);
    return { state: 'awaiting_answer' };
  }

  async confirmBooking(b: BookingRef): Promise<void> {
    await this.deps.sendNotice(b, 'go');
  }

  async cancel(b: BookingRef, why: 'cancelled' | 'lapsed'): Promise<void> {
    await this.deps.sendNotice(b, why);
  }

  async notify(b: BookingRef, notice: VenueNotice): Promise<void> {
    await this.deps.sendNotice(b, notice);
  }
}
