/**
 * How Outpost talks to a venue's booking system (ADR 0049, vendor-integrations.md).
 * Only the manual connector exists: a person at the venue answers an email.
 * Connectors run only in the worker.
 */
export type ConnectorKey = 'manual';

export type HoldResult = { state: 'awaiting_answer' } | { state: 'held'; externalRef: string };

export const VENUE_NOTICES = [
  'reminder',
  'go',
  'count',
  'cancelled',
  'lapsed',
  'renamed',
  'receipt_yes',
  'receipt_no',
  'receipt_withdrawn',
] as const;
export type VenueNotice = (typeof VENUE_NOTICES)[number];

export interface BookingRef {
  bookingId: string;
  revision: number;
}

export type HoldRequest = BookingRef;

export interface ConnectorDeps {
  /** Emails the request for this revision (manual connector). */
  sendRequest(b: BookingRef): Promise<void>;
  /** Emails one notice to the venue. */
  sendNotice(b: BookingRef, notice: VenueNotice): Promise<void>;
}

export interface VendorConnector {
  readonly key: ConnectorKey;
  readonly capabilities: {
    availability: boolean;
    holds: 'by_person' | 'instant';
    webhooks: boolean;
    cancel: boolean;
  };
  placeHold(req: HoldRequest): Promise<HoldResult>;
  confirmBooking(b: BookingRef, party: { people: number }): Promise<void>;
  cancel(b: BookingRef, why: 'cancelled' | 'lapsed'): Promise<void>;
  notify?(b: BookingRef, notice: VenueNotice): Promise<void>;
}
